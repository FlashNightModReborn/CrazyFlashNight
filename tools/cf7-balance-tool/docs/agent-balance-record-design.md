# 武器 `<balance>` v1 落盘、审计与展示契约

**文档角色**：武器平衡记录 schema、权威边界、profile 解析、机器门禁与玩家展示投影的 canonical doc。
**最后核对代码基线**：commit `ff5ea2e95a`；其上工作树已完成首批尚未上线的 weapon balance v1 收敛。

本文件回答“平衡结论怎样可复现地落盘、怎样按基础/进阶形态复算、怎样进入显示层”。具体业务判据与稳定条款 ID 查 [weapon-balance-rulebook.md](weapon-balance-rulebook.md)，本文件不复制条款正文。

## 0. 当前决定

- 公式、系数解释和价格规则的最高权威是 `0.说明文件与教程/武器-技能数值-价格-合成表填写的参考公式（修改后请勿上传git）.xlsx`。
- 当前权威映射：`workbookVersion=1` → SHA-256 `BAC3D341DB2B2BF966C3D473ED4793725BAF0B68BE01BA0D2804A76D6DCB840A`。
- 枪械验收目标是 **`averageDPS≈weightedDPS`**；`balanceDPS` 是中间量，不是本轮通过条件。
- 本功能尚未上线，之前的平铺结构和开发期 strict v2 草案均不是兼容对象。首次上线冻结前统一称 **weapon balance v1**；草案发生破坏性变化时直接迁移 v1，不制造虚假的 v2/v3 历史。
- 只接受 `formulaFamily=weapon + schemaVersion=1`。不存在旧结构读取、自动升级、缺 profile 回退或 `legacy` 状态。
- AS2 战斗逻辑不消费 balance。AS2 只从 compact runtime profile 生成最小玩家摘要；完整证据不进入游戏常驻物品树和 Web 消息。
- `tools/cf7-balance-tool` 是工作簿的派生实现和辅助门禁。若工具与当前工作簿冲突，以工作簿为准，并修工具，禁止反向调整判据迎合工具。
- 霰弹枪压制候选把弱项的原生 `impact` 分母上限收敛到 15，机械摘要由 `balance-sync` 同步。横向分配保留近距离最大段数，`WBR-SHOT-002` 的 split 口径不因远距离覆盖率变化而改写；作用域与人工验收边界见 [霰弹枪压制与横向联弹分配](../../../docs/霰弹枪压制与横向联弹分配-2026-10-14.md)。

## 1. 两层记录模型

同一个审计结论分成两层，但只允许一处人工维护：

| 层 | 路径 | 角色 | 是否进入运行时 |
|---|---|---|---|
| 完整审计台账 | `tools/cf7-balance-tool/records/weapon-balance-audit.xml` | 完整 8 输入、状态、条款、证据、预算、备注和 source digest；人工复核真源 | 否 |
| compact runtime profile | 对应 `data/items/武器_*.xml` 的 item 根 `<balance>` | 8 输入、状态、显示门、input digest、审计引用 | 是，由工具从台账同步 |

工具必须复算 digest，并逐字段证明台账与 runtime profile 一致。禁止手工分别维护两份数值；`balance-sync --check` 发现差异即失败，写入由显式 `--write` 完成。

## 2. profile 身份与有效数据

### 2.1 静态形态

- 基础形态固定为 `profileKey=data`。
- 每个真实存在的 `data_2/data_3/data_4/data_ice/data_fire/...` 都是独立静态 profile。
- 有 `<balance>` 的 item 必须覆盖其全部现有静态 profile；缺任意 profile 时工具失败，AS2 隐藏摘要，绝不回退到 `data`。
- v1 不提供 `inherits`。即使某个变体看似纯视觉，也要么有独立记录，要么先由工具/人类证明并明确生成同值 profile；不能靠隐式继承绕过审计。

### 2.2 有效数据展开

工具与 AS2 必须模拟 `TierSystem`：

1. `data` 是基础数据。
2. `data_*` 的普通字段浅覆盖基础 `data`。
3. `skill/lifecycle/icon/displayname/description` 等顶层特例按现役 TierSystem 规则替换；其中 skill/lifecycle 纳入工具侧机械源摘要。
4. profile 审计发生在强化、配件、角色技能和临时状态之前。

普通强化 Lv1–Lv13 是实例级统一倍率，不产生 13 套静态 profile。未来的实例 DPS 展示应由静态 profile 与实例倍率即时派生。

## 3. compact runtime schema

`<balance>` 放在 `<item>` 根下，与 `<data>`、`<data_*>` 同级；禁止放入 `data_*`，否则会污染战斗数据域。

```xml
<balance>
  <formulaFamily>weapon</formulaFamily>
  <schemaVersion>1</schemaVersion>
  <workbookVersion>1</workbookVersion>
  <profiles>
    <data>
      <dualWield>1</dualWield>
      <pierce>1</pierce>
      <damageType>1</damageType>
      <shotgun>1</shotgun>
      <magPrice>200</magPrice>
      <weightLayers>0</weightLayers>
      <category>1</category>
      <formula>1</formula>
      <status>confirmed</status>
      <displayEligible>true</displayEligible>
      <inputDigest>fnv1a32:00000000</inputDigest>
      <auditRef>weapon:示例武器:data</auditRef>
    </data>
    <data_ice>
      <!-- 独立完整记录；不得只写与 data 的差值 -->
    </data_ice>
  </profiles>
</balance>
```

`schemaVersion` 只描述 XML 结构，`workbookVersion` 只描述公式权威版本。runtime 不重复保存 64 位 SHA；工具代码、规则表和完整审计台账共同维护精确的“版本 → SHA”映射，未知版本或映射不一致必须失败。当前尚未上线的 SHA 草案不提供兼容读取。

`profiles` 使用 profile key 作为子标签，避免重复 `<profile>` 的数组歧义，也让 AS2 可按键 O(1) 选择。每个 profile 必须完整保存八个公式输入：

| 字段 | 含义 | 主要条款域 |
|---|---|---|
| `dualWield` | 双枪/枪位系数 | `WBR-DUAL-*` |
| `pierce` | 穿刺能力系数 | `WBR-PIERCE-*` |
| `damageType` | 伤害类型系数 | `WBR-DMG-*` |
| `shotgun` | 多弹丸/多段预算值 | `WBR-SHOT-*` |
| `magPrice` | 实际弹药价格 | `WBR-AMMO-*` |
| `weightLayers` | 同等级枪械额外强度预算层 | `WBR-WL-*` |
| `category` | 定价种类系数 | `WBR-CAT-*` |
| `formula` | 工作簿公式版本，当前为 1 | `WBR-AUTH-*` |

`status` 只允许 `confirmed | unresolved | invalid`。只有全部门禁通过的 `confirmed + displayEligible=true` 可投影；另外两种状态必须为 false。

## 4. 完整审计台账

台账独有的可选字段 `ammoBudgetMultiplier` 按 WBR-AMMO-003 仅给土豆炮基础形态填 2。缺省按 1 计算。标定与反解时只把 `magPrice × ammoBudgetMultiplier` 作为枪械公式的弹夹价格输入，不能再乘一次。实际价格保留在台账和运行时摘要中，倍率与价格层均不加入 v1 运行时字段和摘要。

```xml
<weaponBalanceAudit>
  <formulaFamily>weapon</formulaFamily>
  <schemaVersion>1</schemaVersion>
  <workbookVersion>1</workbookVersion>
  <workbookSha256>BAC3D341DB2B2BF966C3D473ED4793725BAF0B68BE01BA0D2804A76D6DCB840A</workbookSha256>
  <records>
    <record>
      <auditRef>weapon:示例武器:data</auditRef>
      <itemName>示例武器</itemName>
      <profileKey>data</profileKey>
      <dualWield>1</dualWield>
      <pierce>1</pierce>
      <damageType>1</damageType>
      <shotgun>1</shotgun>
      <magPrice>200</magPrice>
      <weightLayers>0</weightLayers>
      <category>1</category>
      <formula>1</formula>
      <status>confirmed</status>
      <displayEligible>true</displayEligible>
      <inputDigest>fnv1a32:00000000</inputDigest>
      <sourceDigest>sha256:0000000000000000000000000000000000000000000000000000000000000000</sourceDigest>
      <budgetBreakdown>
        <entry><code>acquisition.gold-standard</code><delta>0</delta><ruleRef>WBR-WL-003</ruleRef><evidenceRef>data/shops/npcs/example.json#catalog</evidenceRef></entry>
      </budgetBreakdown>
      <ruleRefs>
        <ref><id>WBR-DUAL-001</id><target>input.dualWield</target><evidenceRef>data/items/武器_示例.xml#item=示例武器/use</evidenceRef></ref>
      </ruleRefs>
      <!-- 普通 confirmed 可省略 note；黄/红必须写不可派生的短说明 -->
    </record>
  </records>
</weaponBalanceAudit>
```

### 4.1 台账闭合规则

- `auditRef` 全局唯一，并与 `itemName + profileKey` 一一对应。
- 台账与 runtime 的 8 输入、状态、显示门和 input digest 必须完全相同。
- `budgetBreakdown.entry.delta` 之和严格等于 `weightLayers`；零层也要有可复核的零贡献依据。
- 超前机制可使用 `mechanic.early-unlock`，只接受 `delta=-1` 且引用 `WBR-WL-008`；解锁门槛和低等级折减仍须逐项证据，不能因枚举通过就自动判绿。
- 封闭改装战术补偿使用 `mechanic.tactical-mod-lock`，只接受 `delta=+1` 且引用 `WBR-WL-010`；证据门逐件读取实际 XML 的允许标签、电力/NOAH 基座、普通挂点封闭和有效单槽配置。该层不进入价格层，也不证明主动发电效果。
- `confirmed` 必须让八个 `input.*` target 都有合法条款和真实证据；获取证据还要通过现役商店/合成等专项索引。
- `unresolved/invalid` 必须 `displayEligible=false` 并提供非空 `note`；`confirmed` 的普通说明由结构化记录生成，`note` 可省。
- v1 不再存在 `rationale` 字段。DPS、残差、条款列表、SHA 和路径均可机械生成，不在每个 item 中复述。

### 4.2 独立价格层与高价金币证据

完整台账可选填有限数值 `priceLayers`，它是 **audit-only**，与原有八个 DPS/业务输入分开；不写入物品 compact balance，不改变 AS2 inputDigest 或 wire schema。未明确映射的记录省略该字段，不能默认从 weightLayers 复制。

当前 evidence 检查器支持“购买限定金币 +1”：必须显式 `priceLayers=1`、`acquisition.high-price.delta=1`，并引用 WBR-MAP-002、WBR-PL-001/003 与 WBR-PRICE-001/002/003 的具体价格 target。检查时从当前物品读取 price、use 和有效等级，按价格双枪系数（长枪 1，短枪 1.5）反验 0.8–1.25；不用 DPS 短枪系数 2。其他价格层映射仍不自动确认。

普通金币获取的独立定价必须另有维护者裁定。当前只接收价格层 1、普通金币贡献 0 且无其他获取预算的映射。WBR-MAP-002 引用规则书中的 `#WBR-MAP-002;<auditRef>;priceLayers=1;dpsDelta=0`，与 WBR-MAP-001、PL-001/003 和 PRICE-001/002/003 一并校验。PL-003 必须指向获取预算的同一精确货位，复用仅购买来源排查与价格反验。见混沌使者案例。

金币购买证据须指向 `data/shops/list.xml` 实际加载的文件和货位，例为 `data/shops/npcs/Pig.json#catalog.53`。核对货位里的内部名，兼容字符串条目和带 `name` 的对象。K 点商店和合成按各自加载清单核对，出现同名商品或合成产物会阻止高价金币层确认。

工具同时扫描 `data`、`config`、`scripts` 中 XML/JSON 的精确物品名和 AS 具名引用。已加载的任务、成就和存档任务覆盖层的奖励字段按游戏的 `#`、`##` 语法取原名，覆盖挑战和追加奖励。配方材料属于消耗侧。物品定义自身、派生字典、资产索引和专供展示的 `data/tooltip/tooltip-catalog.json` 排除在额外来源检查之外，实际运行的奖励目录继续参与复核。动态拼名或通用随机池仍由 WBR-PL-003 的证据说明。工具每次重读价格与获取文件，AS2 的 inputDigest 只绑定其既有输入。

首件确认案例见 [QJZ171](../../../docs/QJZ171-独立物品与Flash资产流程标定-2026-09-05.md)：37 级、888 威力、独立价格层 1、金币 460000；当前属性和历次调整结果见案例末节。内建暴击的效果期望与 formula 1 的基础残差分列，不把补充估算写成公式本身的输出。其中 impact 传 XML 原值 4；玩家面板由 `floor(500 / impact)` 显示 125。

工作簿版本绑定冻结文件 SHA，不能用工作区当前整文件 SHA 静默替换。本案例记录冻结 Git blob 与当前文件的两张相关工作表逐单元格比较：值和公式均一致；只证明本次所用规则未漂移。

## 5. 两种 digest

### 5.1 `inputDigest`：工具与 AS2 共验

固定字段顺序：

```text
itemName, profileKey, workbookVersion, use, bullet, clipname, split, damagetype, magictype,
singleshoot, level, power, interval, capacity, weight, impact,
dualWield, pierce, damageType, shotgun, magPrice, weightLayers, category, formula
```

规范化规则：

1. `itemName/profileKey/use/bullet/clipname/split/damagetype/magictype/singleshoot` 按字符串处理；缺失为 `""`，其他值用 `String(value)`。
2. `workbookVersion` 与后十四项必须是有限数字，用 JavaScript `String(Number(value))`。
3. 每项编码为 `key#<UTF-16 code unit 长度>=<规范值>`。
4. 完整规范串为 `weapon-v1|<项1>|...|<项24>`。
5. 对规范串按 UTF-16 code unit 执行 32 位 FNV-1a，存为 `fnv1a32:<8位小写十六进制>`。

它同时绑定物品身份、profile、工作簿版本、弹种/弹药/射击语义、六个运行数值与八个公式输入。任一项漂移，AS2 都停止投影，直到重新审计同步。

工具与 AS2 共用的当前冻结测试向量为 `fnv1a32:4bbce563`；任何一侧变更字段顺序、数值规范化或 UTF-16 处理而未同步另一侧，测试必须失败。

### 5.2 `sourceDigest`：工具侧完整机械源

工具按稳定键序列化并计算 SHA-256，至少覆盖：

- `itemName/profileKey/use`；
- 展开后的完整 effective data；
- 该 profile 生效的 skill/lifecycle。

结果存为 `sha256:<64位小写十六进制>`，只存在审计台账。它补足 AS2 固定字段摘要无法覆盖的复杂脚本/生命周期漂移；`balance-check` 必须复算一致。

两种 digest 都是防漂移门，不替代来源证据或 Git 审计。

武器更换 `bullet` 时重新计算两种 digest，并复核随弹种变化的规则证据。只改共享弹种的 `continuationChance` 时，概率由 `data/items/bullets_cases.xml` 及枪式模板派生验证。武器字段、技能及生命周期保持相同时，沿用该形态的摘要与既有公式输入。

## 6. 可复现施工流程

1. 冻结 `workbookVersion → SHA` 映射、sheet/cell 和公式版本。
2. 展开基础 data 与全部 `data_*`，检查 bullet、弹药、lifecycle、skill/subweapon 和完整玩家获取路径。
3. 先按规则表建立 `ruleRefs` 与 `budgetBreakdown`，再填 8 输入；不得为追平 DPS 反推系数。
4. 独立复算 `averageDPS`、`weightedDPS` 和带符号残差。超过 ±5% 先转 `unresolved`，不自动判红。
5. 在审计台账写完整记录；普通绿记录不写重复说明，黄/红只写不可派生的短 note。
6. 运行 `balance-sync --check` 查看差异，显式 `balance-sync --write` 生成/更新 compact runtime profile。
7. 运行 `balance-check` 反向读取所有物品，检查 profile 完整性、两种 digest、台账闭合、条款证据与公式残差。
8. 涉及 AS2/Web 时执行定向测试；没有新鲜 Flash trace 时只能报告静态/工具验证，不能声称已编译通过。

本流程不顺手修改 `power/price/interval` 等战斗值。数值整改必须是另一个有明确授权、可独立复核的任务。

合成一层的落盘实例见 [P90印花集](../../../docs/P90印花集与钛合金61式共用激光装配-2026-09-07.md)：33级、5kg、50发、120ms、130威力，`acquisition.crafting` 精确引用 `craft.weapon.057`。DPS合成层与价格层分开；穿刺品类、原料装备折算和加工费均引用工作簿对应页。旧钛合金P90美术交给新物品，既有钛合金P90名称身份保留给机甲稿，不以全局改名代替物品与资产映射。

## 7. 玩家显示边界

ItemDataLoader 加载后，ItemUtil 把 compact balance 提取到独立只读缓存，并从一般物品数据树删除，避免 `getItemData()` 深拷贝审计结构。库存按 `item.value.tier → EquipmentConfigManager.getTierKey()` 选择 profile；商店固定选择 `data`。

AS2 复核 v1 容器、已知工作簿版本、profile 状态、显示门、auditRef 和 input digest 后，只发送：

```js
balanceSummary = {
  state: "confirmed",
  weightLayers: 1,
  formula: 1,
  level: 30
}
```

- 多义节点、未知 tier、缺 profile、过期 digest、黄/红状态均省略整个属性。
- Web 不读取审计台账，不从 price/rarity 推断强度，也不显示 WBR ID、路径、SHA 或 note。
- 当前最高优先级是物品格 `◆层数`；Tooltip 只加简短“同级加权”。DPS 与玩家语言短标签待全量标定和信息层级冻结后再启用。
- 内部条款可以生成受控解释文案，但常态 UI 不直接展示条款编号或自由证据文本，避免信息过载。

## 8. 验证矩阵

换机器或依赖落后时先按 lock 执行 `npm ci`；只运行 CLI/静态检查可加 `--ignore-scripts` 避免启动 Electron 安装步骤。若已有 tsbuildinfo 但 dist 导出落后，先执行 `npx tsc -b packages/core packages/xml-io packages/cli --force` 重建，不用旧声明文件的错误推断源码缺失。本次已补齐 lock 中原先遗漏的 fast-xml-parser 依赖闭包。

在 `tools/cf7-balance-tool` 下运行：

```powershell
npm run typecheck
npm test
npm run roundtrip-check
npm run balance-sync -- --check
npm run balance-check
```

仓库根另运行：

```powershell
node tools/validate-doc-governance.js
git diff --check
```

| 检查 | 证明范围 |
|---|---|
| strict v1 parser | v2/平铺结构、缺字段、多义 profile 不会被兼容 |
| profile resolver | 基础 + 变体覆盖与 TierSystem 一致；缺 profile fail closed |
| digest vectors | TS 与 AS2 对同一 24 项得到相同 input digest；工具复核完整 source digest |
| `balance-sync` | runtime core 可由台账机械生成且无手工双源漂移 |
| `balance-check` | schema、profile 完整性、台账 join、SHA、digest、预算、条款证据和 DPS 绿色带 |
| AS2 定向测试 | base/tier 选择、缓存剥离、错误输入隐藏和最小消息边界 |
| Web/harness | 徽标、Tooltip、紧凑态、ARIA 与敏感审计字段隔离 |

`balance-check` 只要求已经存在 `<balance>` 的 item 覆盖自身全部 profile；不会强迫本轮范围外的所有武器立刻补记录。全量覆盖的目标态与开启顺序已由 [balance-coverage-contract.md](balance-coverage-contract.md) 冻结（2026-09-19，issue #102）。

## 9. 相关入口

- 业务判据：[weapon-balance-rulebook.md](weapon-balance-rulebook.md)
- 通用 XML 约束：[agentsDoc/data-schemas.md](../../../agentsDoc/data-schemas.md)
- 验证矩阵：[agentsDoc/testing-guide.md](../../../agentsDoc/testing-guide.md)
- AS2 → Web 护栏：[agentsDoc/as2-web-panel-migration.md](../../../agentsDoc/as2-web-panel-migration.md)
- 公式实现：`packages/core/src/formulas/weapons.ts`

## 10. 药剂公式族的并行投影

药剂/食品不复用 weapon v1 profile，也不进入武器 `balanceSummary`。其人工方案、机械审计与 item 根旁路同样遵循“只维护一个人工源、其余机械生成”的原则，但使用独立入口：

| 层 | 药剂入口 |
|---|---|
| 业务规则 | `docs/potion-balance-rulebook.md` |
| 人工方案 | `records/potion-balance-plan.xml` |
| 机械审计 | `records/potion-balance-audit.xml` |
| 公式 | `packages/core/src/formulas/potions.ts::computePotionV2Row()` |
| 同步 / 反查 | `npm run potion-balance-sync` / `npm run potion-balance-check` |

同步器必须从实际物品 `<effects>` 派生即时恢复、缓释恢复、Buff、净化和专用韧性输入；不得在计划表再抄一套战斗数值。item 根 `<balance>` 只保存来源等级、域、状态、价格/配额结果、digest 与审计引用，加载后仍由 `ItemUtil` 从一般物品树剥离。

药剂 v2 尚未登记进公式权威工作簿，因此当前全链统一标记 `authorityStatus=workbook-registration-pending`。同步和静态检查通过只证明三份投影一致，不能代替工作簿登记或 Flash 实机验收；`runtime-test-pending` 也不能由公式门自动提升。

## 11. 套装原型的离线建模

钛合金61式原型入口为[models/ti61](../models/ti61/README.md)，强度锚点与结论见[建模记录](../../../docs/钛合金61式套装-原型建模-2026-09-08.md)。该模型读取当前装备、所选插件、生命周期与发射源，显式区分维护者转述的玩家实测、设计参数、源码投影和假设接触率；输出资源守恒、压力脚本与条件伤害敏感性，不修改本契约的八个武器输入、公式系数或审计状态。

使用`python -X utf8 -B tools/cf7-balance-tool/models/ti61/test_model.py`、`model.py`与`model.py --check`复算。历史候选和模拟策略维护于该目录`parameters.json`；当前运行原型数值从胸甲与钛合金P90的生产XML读取，报告默认写入`tmp/ti61-model/`。由模型试算出的171基础威力不等于已批准改值；本轮171的套装条件机制同步追加到现有unresolved台账说明，保留四层基础输入；P90的额外发电在套装ADR分列记录，完整武器层数仍待S3量化，不通过修改公式系数伪造confirmed。模型的守恒回归不能代替Flash编译和实际战斗标定。

AS2获取引用复核按完整引号内物品名匹配，避免将钛合金变体归到同名原枪。仅排除`scripts/类定义/`内专用`test/*Test.as`夹具；其他脚本中的单双引号精确物品名仍进入高价购买限定复核，不能靠普通脚本取名Test.as跳过。

2026-09-10 的 JK 反馈推演增加 `models/ti61/jk_followup.py` 入口，命令与证据边界仍集中在该目录 README；[推演结论](../../../docs/钛合金61与171-JK反馈后数值推演-2026-09-10.md)明确区分源码发射、假设接触、完整两招和候选技能。副射、真伤盾及血剑换算尚未实装，未修改武器公式/工作簿/生产 XML/台账状态。60 发不扩容是本轮主配装，不覆盖历史模型的扩容样本。
## 12. 防具公式族的并行投影

防具不复用 weapon v1 profile，也不进入武器 `balanceSummary`，与药剂同样遵循“只维护一个人工源、其余机械生成”的原则，但使用独立入口：

| 层 | 防具入口 |
|---|---|
| 业务规则 | `docs/armor-balance-rulebook.md` |
| 人工方案 | `records/armor-balance-plan.xml` |
| 机械审计 | `records/armor-balance-audit.xml` |
| 公式 | `packages/core/src/formulas/armor.ts::computeArmorRow()` |
| 同步 / 反查 | `npm run armor-balance-sync` / `npm run armor-balance-check` |

同步器必须从实际物品 `<use>` 与 `<data>` 派生公式类别（`手部装备` → `glove`、`颈部装备` → `necklace`、其余 → `standard`）及等级、防御、HP/MP、伤害、刀/枪加成、重量、空手与法抗输入，不得在计划表再抄一套战斗数值。法抗校验按 `防具!C31` 执行「单项有效抗性独立卡 `magicDefMaxCap`、多属性分数线性合并计入总分」；正向 `<全属性>` 按 AS2 运行时 8 种魔法伤害属性（`基础/电/热/冷/波/蚀/毒/冲`）展开计分与上限复核，并在 `formula` 模式限制仅上装/下装且 `≤ 15`。审计账本记录 `<armorType>` 与 `<maxSingleMagicDefence>`；item 根 `<balance>` 维持平铺结构，保存层数/系数、三种总分、推荐价与市场价、状态、两种 digest 与审计引用，字段序固定。

防具公式已登记在权威工作簿「防具」「装备价格」页，因此没有药剂那样的 `authorityStatus` 保留态，记录可直接按证据分流为 `confirmed` / `unresolved` / `invalid`。plan 用 `workbookVersion` + `workbookSha256` pin 现役只读工作簿的实算快照（与 potion 家族 pin 的同一文件）；weapon 家族注册的 v1 映射是 2026-07-23 基线，armor 不复用该映射。

数值加权（M 层，`weightLayers`）与价格加权（E 层，`priceLayers`）分离：M 层闭等于 `budgetBreakdown` 全部条目 delta 之和，E 层只计 `acquisition.high-price` 条目，两者都是硬闭合。item 标签无 AS2 投影属设计如此——当前没有任何 AS2 消费者读取防具 `<balance>`，加载链不需要剥离逻辑。plan 不强制整文件 coverage：未登记的防具物品没有 `<balance>` 不算漂移，armor 家族也只允许登记 `data/items/防具_*.xml`。

仅有金币／合成途径的防具可省略 `expectedKPointPrice` 与 `kpointEvidenceRef`；二者必须同时提供或同时省略。出现 `acquisition.kshop` 时则强制提供，且 `kpointEvidenceRef` 仅接受 `data/kshop/*.json` 执行实际商店零售价及误差校验。付费合成使用 `acquisition.kpoint-cost` 时，在其预算条目的 `evidenceRef` 指向 `data/crafting/<文件>.json#<recipeId>`，核验配方存在且 `kprice > 0`，不填写零售 K 价字段；同时遵守工作簿 `装备价格!D27`，含合成或副本掉落等非直购获取层时不得添加正向 `priceLayers`。派生审计仍给出公式推荐 K 点值，但省略字段不代表已配置 K 点出售。

重装特勤按维护者指定统一 21 级，高价 1＋合成 1；防具沿特战配比、两枪按同系物理弹道拟合，手电仅照明。基础数值及价格已入账，获取链和实战保留 `unresolved`。沙鹰保留快射穿刺、暂去斩杀并付一层超前代价；警棍攻防切换预算尚未启用。复算及来源见[重装特勤说明](../../former-sheriff-assets/README.md)与[模型](../models/former-sheriff/model.ts)。

### 打桩机的专项拟合

[打桩机模型](../models/pilebunker/README.md)按维护者裁定把原版3层、重锤5层的额外预算通过刀页锋利度差转让为防护，枪械面板保持0层并使用榴弹弹药。它不改变v1公式或给其他装备增加高价层；完整机制仍为unresolved。运行倍率已按维护者授权从精确拟合收口为N1的1.5倍及S1的1.5/2/3档，模型同时报告相对差值；满仓与扩容按机械三窗分档。维护者已确认既有机制当前实战无问题；专属材料获取途径另按决定冷藏，仅保留修改器取得，不写成已完成正常投放。

2026-10-03后续裁定：原版加入0层590物理锋利度的普通锤，两形态主仓换弹延迟+200%，翻滚技能补弹沿用原链。模型单列动画负担300及技能路径，保留原基础枪械求解值；不能利用更慢换弹重新抬高威力，也不能把工作簿900ms基准报告成现场换弹时间。
