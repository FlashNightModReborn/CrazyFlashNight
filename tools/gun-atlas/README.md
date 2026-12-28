# CF7 枪械结构和锚点图谱

本工具生成离线候选数据。首批标注覆盖 337 件枪械、394 个基础或进阶数据块、386 个不同外观、36 个换弹族、25 个源包。只读取装备与美术资产，不调用 Flash CS6、模型或游戏。统计不代表已通过运行时验收。

## 重建和核对

在仓库根目录运行，使用 Python 3.12、Pillow 和 NumPy。还需检出仓内 `tools/skill_catalog/swf.py`、物品 XML、装扮 manifest 与 PNG、源 SWF 和相应 XFL 或 FLA。脚本从自身路径定位仓库。

```powershell
# 从真源重新生成四份派生文档。默认不生成图片或临时目录。
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py
# 在内存中按现役 XML 与资产重建，比对四个文件（允许 Git 的 CRLF 转换），不写文件。
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py --check
# 独立验证条目、槽位、共享外观、SWF 文件摘要、嵌套动画、来源冲突和人工修订。
python -X utf8 -B tools/gun-atlas/test_atlas_integrity.py
# 可选，在空目录生成独立副本并校验。
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py --out-dir tmp/gun-atlas-rebuild
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py --out-dir tmp/gun-atlas-rebuild --check
```

### 权威输入与派生文件

- `data/gun-atlas/annotations.v1.json` 保存原始视觉标注（含后续圣骸）、逐项裁决和历史校验，按外观确定排序，一行一项。首版由全量批次各片最后的 v2 记录和 12 枪校准结果合并，同已交付 atlas 的分类、坐标、事件、备注和裁决逐项比对。新增或替换原始标注、换源重标时先在此文件显式审阅变更。
- `data/gun-atlas/overrides.v1.json` 保存人工复核增量。相同外观再次导入时仅覆盖提供的点和字段。历史标注不被覆盖。需要撤销某个点时在增量里移除对应键后重建，可见枪口和枪口附件必须成对移除。
- `data/items/list.xml`、`data/items/equipment_mods/list.xml` 及其子文件提供当前物品、形态和插件元数据。美术信息来自装扮 manifest、PNG、SWF、XFL/FLA 和 `data/items/asset_source_map.xml`。每次构建重新解析，并从标注和增量重新运行不变量检查。输入变化引起外观集、原始枪口或引用关系失配时构建报错，交由美术复审。
- `tools/gun-atlas/schema.json` 是标注协议。输出 `atlas.v1.json`、`reload-families.v1.json`、`svg-feasibility.v1.json` 和协议副本 `schema.v1.json` 均位于 `data/gun-atlas/`。兼容字段 `generatedAt` 沿用标注的 `capturedAt`，不随构建时钟变化。检查当前性用 `--check`。
- `extract_inventory.py --out-dir ...` 仍可单独导出研究清单和分片计划。早期 `cluster_workflow.py`、`stage_ops.py`、`stage5_horizontal_audit.py` 属外部工作流的历史采集脚本，部分依赖宿主注入。临时清单、分片、联系表不参与当前构建，历史分片的改动也不会自动写回真源。

### 离线微调

```powershell
# 可选，生成 fleet_review.html、网格、叠图和联系表，--skip-sheets 可跳过联系表。
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py --review-dir tmp/gun-atlas-review
# 打开上述审阅台，导出已复核的增量，路径按实际文件指定。
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py --apply-overrides path/to/gun-atlas-overrides.json
```

修订仅接受有效外观、已知美术锚点、有限坐标及人工状态和备注。导入失败不会先写入无效修订。重新构建后，按需重新生成离线审阅台。人工确认锚点仅适用于该标注，游戏验收和同名资产消歧仍需独立证据。

## 消费边界

发现持枪、换弹或插件与标注不符时，先按[枪械演出索引](../../agentsDoc/art-direction/README.md)分清静态来源、动作重标和发射现场。

### 物品、形态与插件

`itemsIndex[物品名].forms[data|data_ice|data_fire|data_claw|data_relic]` 包含 `dressupId` 与该物品该形态的 `gameplayFlags`。进阶数据先继承基础数据，再覆盖显式值。原有 `baseDressup`、`variants` 和 `dressups[外观].gameplayFlags` 仍可读，后者仅代表主物品，不能用于共享外观其他宿主。极品 UZI 战术版与 KING 版共用外观，弹容量与槽数各自独立。`runtimeForms.slugForm` 单列雷明登 870 双态型的独头弹外观引用，条件和弹道以 `EquipmentCalculator` 为准。

`modslot` 为 XML 显式字符串或 null，来自 `data/modslot`。数字 `effectiveModslot` 在未指定时按 `ItemUtil.getDefaultModSlot` 的基础等级计算，1–11 级 3 槽、12–29 级 2 槽、30 级起 1 槽，显式 0 不回退。`allowedModTags` 缺省为 null，显式空白或畸形列表为 []。`blockedTags` 与 `inherentTags` 分别表示禁止与固有结构。原 `allowedModPolicy` 仅提示是否有白名单。

`visualMods` 按现役列表摘录 8 类可视标签的 27 个候选插件，记录排除类型、授予类型、根标签与条件分支。实际安装、互斥、供给和技能权威是 AS2 的 `TagManager` 等现役逻辑。渲染读取已生效插件与实际外观，`modSockets.*.supported` 仅为美术建议。技能源和生命周期仍查物品与脚本。

### 坐标、来源与演出

局部单位为装扮元件 Flash 像素，原点为注册点，向右和向下为正。角度 0° 向右、90° 向下。保留 `anchors.muzzle` 的原 SWF `枪口位置` 或 `枪口位置0`，`visualTip` 与 `modSockets.muzzleDevice.mountPoint` 成对指向可见端面。双枪口、变形和逐帧切换还要核对动作当前状态。

`provenance.sourceConflict` 记录同名多源候选、文件可用性与各 SWF 第一帧枪口。当前 7 个同名外观需要核实实际载入源。尤其 G36 的对话框版本为 (209.1, -32.15)，things 版本为 (186.1, -41.15)，清单中的新的动作.swf 未找到。确认战斗实例前不要将 UI 标注直接用于战斗接线。其余同名项目即便枪口相同也不能证明全部部件相同。

换弹族的 `canonicalStages` 为组内最常见的事件顺序，逐外观仍查 `reloadEvents`。动画时长、手部运动、分件父子关系、弹药提交和中断处理仍由正式实现确定。不要根据估计的美术时序改变游戏逻辑。

### 静态分件风险

`svg-feasibility.v1.json` 保留原根层 `rootTier` 和 `rootBlockers`，`tier` 使用递归筛查结果。按外观遍历所选源包中全部帧和图层的子实例，跳过枪口位置和刀口位置标记，同库元件去重。子级阻断项给出引用链、文件和风险；未解引用会导致正式重建失败。

下表是首批 386 款的历史对照。当前全量分布读 [可行性清单](../../data/gun-atlas/svg-feasibility.v1.json) 的 `summary.rootTiers` 和 `summary.tiers`。

| 级别 | 根层 | 递归 | 用途 |
|---|---:|---:|---|
| A | 42 | 32 | 根层名称疑似弹匣或存在多实例，需人工辨认部件和注册点 |
| B | 243 | 221 | 待拆候选，未证实可独立运动或无损往返 |
| C | 101 | 133 | 存在多帧、脚本、遮罩、滤镜等风险，优先保留原生子件 |

首批递归筛查剩下 253 项 A/B。P90 的 50 帧弹匣、M249 的 4 帧弹链和铁枪的 41 帧子件都在 C。变体武器中 31 个根层带滤镜的涂装仍有独立纹理或图形。继承关系只提供核对线索。以上均未证明 SVG 往返质量或动画可用率。
