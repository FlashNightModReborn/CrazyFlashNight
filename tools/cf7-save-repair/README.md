# cf7-save-repair

离线检查 CF7 角色 JSON 中的 `U+FFFD` 替换字符和重复技能行。默认只读输入，报告输出到终端。修复结果仅能导出到单独的新目录。两个入口都拒绝旧参数 `--apply`。

## 扫描和导出

在本目录运行 `npm ci` 安装依赖。以下示例假定 `D:/review` 已存在，两个导出子目录尚未创建。字符扫描从项目根下的 `launcher/data/save_repair_dict.json` 加载词典。

```bash
npm run scan -- D:/review/input.json --project-root ../..
npm run scan -- D:/review/input.json --project-root ../.. --json
npm run scan -- D:/review/input.json --project-root ../.. --export-dir D:/review/text-01
```

先核对报告中的候选、占位与删除项。任何需要人工处理的字段、修复键冲突或残留替换字符都会阻止本次字符修复导出。

| 层 | 典型字段 | 处理 |
|---|---|---|
| L0 | 角色固定槽位、`lastSaved`、`ext` | 保留原值，要求人工核对 |
| L1 | 装备、物品名、模组 | 根据词典和本档引用匹配。歧义需人工核对，无法匹配时按字段规则处理 |
| L2 | 任务、击杀统计、技能名、发型、收藏 | 修复高置信度匹配，按字段规则清空或移除其他损坏项 |
| L3 | 物品来源缓存、部分设置等 | 按规则移除损坏项或清空固定槽 |

## 重复技能行

先比较每组重复技能的等级、类型和启用状态。导出时每组须用一次 `--keep-row`，填入报告中的从零开始的行号，并提供固定确认短语。以下行号仅为示例。

```bash
npm run repair-skill-duplicates -- D:/review/input.json
npm run repair-skill-duplicates -- D:/review/input.json --export-dir D:/review/skills-01 --keep-row 12 --keep-row 37 --confirm DUPLICATE-SKILL-ROWS
```

工具逐项复核计划中的保留行和清除行，将副本中未选中的重复行原位置换成 `["",0,false,"",true]`。其余技能、行序及快捷槽保持原样。此命令只处理重复行。

## 交给 Host 审查

- 导出目录的父目录必须存在。拒绝已有目标、`saves` 及其子目录、存在 `.writer.lock` 的目录树、历史目录和链接路径。若输入内容在处理期间变化，须重新扫描。
- `candidate.json` 是**未经验证的业务副本**。工具不验证来源凭证，去除顶层 `_store`，保留原 `lastSaved`、书架和回执数据。它无权生成或修复存档身份。
- `review.txt` 记录来源、修复内容与导出状态。审查后用启动器的角色导入流程选择 `candidate.json`。Host 会独立检查结构、损坏、设置回执与书中档关联，可以拒绝导入。只有 Host 完成导入才会生成正式角色存档。
- 请保留输入原档。**不得将候选或审查记录直接复制到 `saves`、覆盖当前角色或修改历史档。** 工具不读取 SOL，不维护存档历史，也不会启动游戏。

## 测试

```bash
npm test
npm run typecheck
```

命令行测试仅使用临时合成文件。覆盖只读扫描、独占创建、原档保护、拒绝旧参数、损坏扩展和过期输入、去除存档身份，以及保留时间戳和技能槽。Host 导入与实际游戏需单独验证。
