---
name: cf7-weapon-variant-balance
description: 批量新增或调整属性涂装、武器换皮/进阶形态，并涉及数值台账、材料配方、改装兼容或原生与 Web 资产时使用。纯文字修订和单件无数值资产微调不触发；平衡公式、发布协议仍服从原 canonical。
---

# 武器变体与平衡闭环

## 权威入口

先读 [游戏设计](../../../agentsDoc/game-design.md)、[数据结构](../../../agentsDoc/data-schemas.md)、[美术装配](../../../agentsDoc/art-asset-assembly.md)。

再读 `tools/cf7-balance-tool/docs/agent-balance-record-design.md`、`weapon-balance-rulebook.md`、`melee-balance-rulebook.md` 与 `operation-manual.md`。后三份同在该 docs 目录。

数据门按 [测试详情](../../../agentsDoc/testing-details.md#data) 与交付阶段选择，本 Skill 不减免现役必跑门。

## 1. 冻结真实交集与变更边界

记录 HEAD、既有脏树、目标基枪与变体、当前图标/装扮、数值和弹药。把纯换皮、属性进阶、改装插件和新发射机制分开。从现役物品加载表及 TierMapping 计算交集，逐件列出内部键、显示名、槽位、源物品、各 data 形态及资产名；勿按历史清单或后缀推断覆盖。

输入为 `data/items/list.xml`、`data/equipment/equipment_config.xml` 及其引用的实际文件；核对 `git ls-files`、实际加载顺序、TierMapping 当前结构、重复键及所有 `data/data_*` 形态后再锁定批次。

按内部 identity 关联；历史批次数量、改装键和测试计数不能成为成功条件。

## 2. 先判语义，再改数据

逐形态核对等级、价格、弹药、属性伤、插件覆盖/互斥、改装资格、材料获取与配方扣料。继承条件层和原枪机制，新增规则必须有现役消费证据。高级普通弹最低档等规则回到当前 rulebook，不凭武器名、等级印象或旧注释推断。

黑爪案例的 `damagetype=破击`、`magictype=精英` 不附送同名插件全部效果；仅首领键也不等于精英。转换插件可能覆盖属性，须在当前装备初始化、插件 merge、弹丸工厂及伤害结算源码中追踪最终字段，核实护盾吸收、精英/仅首领/凡俗、同名插件与灰蛊组合，不以历史案例代替现役实现。

保持材料 catalog、配方、引导文案、Tooltip 与原生/Web 预览一致。生成字典先审 authored 输入与差分；不能手改派生摘要或全量重写无关条目来消除门禁错误。

## 3. 绑定工作簿、台账与求解口径

按设计合同锁定权威工作簿及登记 SHA-256；复跑旧研究须找匹配的历史 Git blob，同名当前文件不能替代。每个形态在对应台账有独立完整记录，缺项不能回退 base。层预算和取得路径保留具体证据及排除理由；材料成本、精英特攻等层值按当前规则逐件裁决，不能照搬黑爪批次的数值。

对齐远程与近战的公式和取整。历史远程默认求解器以 `balanceDPS` 为目标，而台账验收比较实际平均 DPS 与 `weightedDPS`；不能把默认求解器报告“converged”当加权预算通过，也不应为本批破坏既有默认。

远程加权求解与默认求解入口见 `tools/cf7-balance-tool/packages/core/src/formulas/weapon-solve.ts`（`solveWeaponPowerForWeightedDPS`、`solveWeaponPower`），近战行计算见同目录 `melee.ts`（`computeMeleeRow`）；调用前核对当前导出、参数、目标、取整与残差口径，不猜测签名或另造重复 CLI。

工作簿校准必须验证列/行映射正确、实际样本数大于零且等于预期。旧导入器曾因表头行偏移而“零比较成功”。求解后重新计算整数结果和残差，保留无可行整数、待裁决、待弹丸证据等状态。结构合法、摘要同步、测试绿色均不能代签玩法平衡。

## 4. 分层跑数据门并检查实际报告

先读 `tools/cf7-balance-tool/package.json` 与操作手册确认脚本参数及读写边界，在该工具目录按影响面执行 `balance-sync`（只读对账传 `-- --check`）、`balance-check`、`roundtrip-check`，以及 `weapon-summary-parity`、`weapon-summary-consumers`、`weapon-summary-compatibility` 等消费者一致性检查。

检查本批全部身份是否实算、台账和输入/source digest 是否一致、XML 往返是否损失、遗漏项与残差是否为空。源码语义变化造成 digest 漂移时先裁决输入，不能仅刷新摘要。全量门的既有失败保留准确范围；在另一个修补副本通过，不等于交付树全量通过。

若改到现役 unified61 共用改装策略，读取其 README 后按影响面运行 `tools/unified61-assets/sync_probe.py --check`（只读校验，`--write` 会改写探针）、`tools/unified61-assets/check_mod_policy.py` 与 `scripts/run-unified61-tests.ps1`；稀疏检出须包含 runner 所需的全部 include，不把缺文件失败误判为功能缺陷。

## 5. 完成美术闭包与业务验证

作者源资产/XFL 变更时按 [美术管线 Skill](../cf7-asset-pipeline/SKILL.md) 保留供体语义、编译实际作者库并定向烘焙；图标帧按武器/材料各自合同，核对 report 和真实图像。仅映射变化按现 SWF 与映射/bake 合同处理；资产和映射均未变的纯数值/配方改动跳过 CS6 与烘焙。原生、掉落与 Web 分别验收。

原生/实机矩阵从以下维度选择本批命中项，覆盖实际机制差异：基础→进阶、互斥转换、库存恰足与不足、同名插件/转换插件、单持/双持、远程/近战、精英与仅首领、保存后重读。使用隔离档记录消耗与回执。发射次数、hit 回调数和模拟 DPS 不能互换；涉及新弹型、射线、穿刺、弹量或射击节奏时必须从真实最终弹丸与结算取证。

美术步态调整不自动授权旧数值生成器重算现役属性；预算调整也不能顺带改非目标 NPC 固定配装。若机制模型尚未覆盖，输出 unresolved 与最小本地验证项。

## 6. 交接与收口

交付当前批次矩阵、逐件台账证据、公式/取整报告、源与产物 SHA、生成差分、消费者结果、未通过全量门及待实机项。源码提交、候选、正式晋升和标准入口分别报告。子集验证不能代签整批合成、互斥和存档验收。

将只读审计交给 [跨端审阅 Skill](../cf7-readonly-handoff/SKILL.md)；正式发布与关单另按本轮授权及相应 Skill。核验远端身份，交接临时树与证据保留点；历史记录不授予提交、清理或上传权限。
