# #438 废弃鼠标资产退役工具与证据

这是 `CFN-438-PRO-R0R6` 的定向交付，不是运行时子系统。冻结基线为 `45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1`。

整体结论与接手顺序见 [施工报告](../../docs/reports/CFN-438/README.md) 和 [原生验收交接](../../docs/reports/CFN-438/native-handoff.md)。

## 复验入口

在仓库根、Python 3 + lxml、Node.js、Git 可用的环境运行：

```text
python tools/legacy-mouse-retirement/run_cloud_checks.py
```

默认将日志写入 `tmp/reports/cfn438-cloud`，执行源逻辑、资产字节回放、确定性生成、RSL/发布闭包和 asLoader 派生源检查。asLoader 工具会更新其既有临时派生缓存；不会编译或写任何 SWF。两个冻结基线反例运行器预期分别失败 19、30 项；总门明确验证这些精确计数，不能把任意失败当作反证成功。

## 文件与责任

| 入口/证据 | 用途与边界 |
|---|---|
| `asset_inventory.py` | 按 Git 跟踪作者枚举 XFL/ZIP-FLA，解析 Button 定义/实例、嵌套引用、导出消费者、帧/层、非 Button 事件、旧字段。4 个 OLE 样例显式记未解析，不假装零命中。 |
| `inventories/asset-inventory.json.gz` | 冻结普查及 A–E 人工裁决，gzip 内容为 UTF-8 JSON；不是 grep 计数。 |
| `inventories/candidate-inventory.json.gz` | 候选全量复扫；保留未消失的有效/待证实消费者。 |
| `inventories/asset-buttons.csv` / `asset-projects.csv` | 可直接筛选路径、成员、层/帧、实例、linkage、反向消费者、分类、施工和风险。 |
| `inventories/asset-mutations.json` | 每个实际修改源/成员、before/after SHA-256 与变更理由；精确发布闭包从它派生。 |
| `reviewed-scripts.json` / `as2_frame_scripts.json` | 只允许已审查的 exact-script 摘要，不按名字或友敌标志批量删按钮。 |
| `retire_assets.py` | 默认预览；`--verify-base` 从冻结 Git 源重放并逐字节比较候选；只有显式 `--apply` 写作者源。对已应用候选不要再执行 `--apply`。 |
| `fla_zip.py` / `test_assets.py` | 精确替换 ZIP-FLA 成员，保留未改 local record、名称字节/flags/attributes/descriptor/Adobe 布局；CRC、非目标结构及时间轴断言。 |
| `as2_inventory.py` / `as2_review.md` | 2,970 个跟踪 AS2/template 的读写者及兼容保留裁决。 |
| `tests_as2.js` / `as2_frame_tests.js` | 真实源函数提取/已审帧脚本行为测试；后者必须配合 `as2_frame_rules.py --verify-candidate` 绑定实际候选。均非 AVM1。 |
| `verify_generators.py` | T600/蛮蛮完整重建比较，检查时不写生产美术文件。`--refresh-reviewed-manifest` 只供本次受限 receipt 更新；通常不需要。 |
| `native-fixture/` | 四状态 native Button 对照，云端只验证结构；必须本地 CS6/FP20 运行。 |

单独复验源回放：

```text
python tools/legacy-mouse-retirement/retire_assets.py --inventory tools/legacy-mouse-retirement/inventories/asset-inventory.json.gz --verify-base 45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1 --output tmp/reports/cfn438-replay.json
python tools/legacy-mouse-retirement/verify_generators.py
python scripts/tools/xfl/audit.py flashswf/arts/things0 --retired-mouse
```

最后一条会继续报告既有 XFL 检查问题；应与冻结对照比较，不能因为本单第九项归零就忽略其它失败。不同机器的绝对路径/运行时版本不构成相同的原生证据。完整原生发布与验收命令位于报告目录，不由这些 Python/Node 工具代签。
