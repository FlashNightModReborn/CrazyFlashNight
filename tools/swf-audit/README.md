# tools/swf-audit — SWF / 地图层审计工具

基础 SWF 扫描为纯 Python，无需 ffdec / JVM。ScreenShake 发布后门另用 FFDec 导出 AVM1。
首次产出于 2026-05-20「背景层卡顿审计」（commit `0f6c8c4ac` 后续）。

## swfscan.py — 通用 SWF 扫描器（核心工具，可复用）

直接解析 SWF 二进制：FWS/CWS/ZWS 解压 → RECT 尺寸 → 标签遍历 →
`DefineShape*` / `DefineBits*` / `DefineSprite` 等直方图 → 递归提取
`PlaceObject2/3` 的**实例名**（含 PlaceObject3 ClassName/Filter 标志位的正确处理）。

```bash
# 扫描目录或单文件，输出 UTF-8 JSON
python tools/swf-audit/swfscan.py -o out.json flashswf/levels flashswf/backgrounds
python tools/swf-audit/swfscan.py flashswf/levels/地图-靶场.swf      # 不带 -o 则打 stdout
```

每个 SWF 产出：`bytes sig ver w h frames fps shapes bitmaps sprites actions names[]`。
典型用途：查某地图是否含某命名实例、统计矢量/位图占比、批量取尺寸。
注意：`print()` 在 GBK 控制台会炸，务必用 `-o` 写文件，再用 Python 读 JSON。

## ScreenShake 源码门与发布后 SWF 门

使用 Python 3.11+ 和 lxml。把 `AUDIT_OUT` 设为仓库外的绝对目录。

```bash
python tools/swf-audit/camera_write_scan.py --repo . --out "$AUDIT_OUT"
python tools/swf-audit/camera_write_gate.py --inventory "$AUDIT_OUT/source-writes.json" \
  --mode new --report "$AUDIT_OUT/new-gate.json"
python tools/swf-audit/verify_published_swfs.py --repo . --out "$AUDIT_OUT/published"
python -m unittest discover -s tools/swf-audit -p "test_*.py" -v
```

全量源码扫描读取当前工作树的 Git 跟踪文件和未忽略的新文件，覆盖 AS2、含脚本的 XFL XML 和 ZIP FLA 源稿。
`--paths <file> ...` 可做局部诊断。全仓门要求与 inventory 同批生成的 coverage JSON，默认从同目录读取，也可显式传入 `--coverage`。
`new` 和 `live-clean` 都检查 30 条已删指纹、11 个 XML 的现役源码闭包和全仓新增写入，并逐条列出 26 条历史债。
`clean` 额外拒绝任何剩余历史债。写入违规退出 2，指定 `--require-complete-coverage` 时，写入检查通过但覆盖未决退出 3。
JSON 保留解析失败、动态审阅项、非 ZIP FLA 和扫描分母。

六库实际发布后运行 SWF 门。Java 默认从 `JAVA_HOME`、PATH、Adobe Animate 2024 的 JRE 依次查找，可用 `--java` 指定。
工具为六个目标各导出 AS2 和 P-code，核对原始 AVM1 动作数、Import/Export 名称、11 个导出锚点和源稿新鲜度。
每个导出进程使用 768 MiB heap，动作超时 15 秒，导出超时 100 秒，墙钟上限 120 秒，最多并行四个进程。
每次运行生成新目录及 `published-swf-receipt.json`，记录 XML、SWF、策略、FFDec JAR、脚本导出的 SHA-256 和验证结果。
两道门均为有界静态检查，动态行为、实际加载和游戏体验仍需按专项验收。

## hurtbox_audit.py — 受击框旋转作用域离线审计

入口为 Python 3.11+、lxml、Git；全量扫描不依赖 CS6、Java 或 FFDec。
先完整检出待审基线字节，`--ref` 固定枚举的 Git commit，`--out` 必须为仓库外目录。
缺文件、LFS 指针、工作树与冻结 blob 不一致、未知语义均留明确记录。

```bash
python -B tools/swf-audit/hurtbox_audit.py --repo . --ref HEAD --out "$AUDIT_OUT"
python -B tools/swf-audit/hurtbox_supplement.py --repo . --primary "$AUDIT_OUT" \
  --out "$AUDIT_OUT/supplement"
python -B tools/swf-audit/hurtbox_review.py --repo . --audit "$AUDIT_OUT" \
  --out "$AUDIT_OUT/risk-register.json"
# 局部诊断：明确标 targeted，不能用于全仓覆盖声明。
python -B tools/swf-audit/hurtbox_audit.py --repo . --ref HEAD \
  --paths flashswf/arts/things5 flashswf/arts/things5.swf \
  --out "$AUDIT_OUT/things5"
python -B -m unittest discover -s tools/swf-audit -p "test_*.py" -v
```

主入口覆盖全部 tracked XML/XFL/FLA/SWF、AS2、模板及常用后缀的全仓生成器源码；
ZIP FLA 逐 XML 成员读取，不执行生成器。所有输入、代码版本及输出文件保留哈希。
完整普查还必须执行 supplement：对主报告以外的全部 tracked 路径归类，
读取剩余代码后缀（含 mjs/cjs/tsx/mts/C#/Java/batch 等）、非标准容器和 ZIP/SWC 源快照；
以真实 FWS/CWS/ZWS/ZIP magic 路由，防止把 ComicTool 的 CWS `.bat` 当文本跳过。
归档按共享解包预算读取 XML/SWF/源码，深层或不能绑定当前 owner 的项目明确留 E。
常规媒体、文档、原生/第三方执行文件逐项列出排除理由；EXE/JAR 内嵌载荷不被认证。
补扫读取冻结 Git blob，主报告读取工作树并核对冻结 blob，二者分别保存来源。
`--primary` 的工具与产物哈希必须一致，补扫不得覆盖主报告；新增 A 退出 1、未决退出 2。
它保留独立 `cfn514.supplement.v1` 报告，不将补充结构可读冒充 AVM1 语义通过。
`hurtbox_source.py` 以工程/元件/时间轴/实例/半开帧区间定位赋值；
`hurtbox_swf.py` 复用 `swfscan.py` 解包和 AVM1，重放深度、Move/Replace 和实例 ClipAction，
仅证明受支持的直线读写。别名、动态换装、复杂控制流、无法闭合的引用保留审阅状态。
`hurtbox_closure.py` 维护声明式导入/导出与消费关系；静态加载闭包不代表玩家包实际加载成功。
`hurtbox_review.py` 生成有来源/产物哈希的候选登记、有限脚本投影对比与直线填充几何；
曲线、描边、mask 等不猜测边界，源/产物同名不代表新鲜度或完整语义一致。

主入口退出码：0=受支持范围静态清晰；1=静态 A 候选；2=覆盖或身份未决；3=调用/致命错误。
分类 A=反射与同步区间相交、B=其他同步审阅、C=保留合法被投、D=复杂/未知；
E 由 coverage-gaps 表达，F 仅能由有出处的历史/停用证据人工裁定。
没有原生证据时 A 也不是已确认缺陷，不根据同文件关键词共现批改资产。

`report.json` 为 `cfn514.hurtbox-audit.v1`：分母、各层统计、coverage gap、toolInputs、输出哈希与退出状态；
`inventory.jsonl` 绑定原始 Git blob，`archive-members.jsonl` 绑定 ZIP 成员；
`source-records/source-units/swf-reports.jsonl` 保留身份与分析事实；
`source-candidates/source-findings/swf-findings/coverage-gaps/dynamic-review/declared-closure.json` 保留可复核明细。
所有 XFL/SWF 区间统一 0 基 `[start,end)`，原生帧号需加 1。
输出中的 `nativeStatus=NOT_RUN` 不会被离线通过自动升级。

原生微型实验与实战观测副本见 [hurtbox_native/README.md](hurtbox_native/README.md)；
兽王虎修复与平射验收见 [CFN-514 本地验证](../../docs/reports/CFN-514/LOCAL_VALIDATION.md)。
全仓覆盖、P1 门禁裁决及原生复验步骤见[云端报告](../../docs/reports/CFN-514/CLOUD_REPORT.md)与
[原生接手](../../docs/reports/CFN-514/NATIVE_HANDOFF.md)。不新增生产每帧工作或强制 CI。

## audit_levels.sh — levels 背景实例覆盖度审计

对 `flashswf/levels` 每张地图（dir / FLA-zip / ffdec 反编译纯 SWF）检查是否含
实例名「背景」「deadbody」的 `DOMSymbolInstance`，判定能否被 `_root.贴背景图()` 烤位图。
依赖 `tools/ffdec/`（仅用于无 FLA 的纯 SWF）。

## analyze.py — 汇总报告

读 `swfscan.py` 的 JSON + `data/environment/*.xml`，交叉核对背景实例覆盖度、
环境 XML 一致性（重复单值标签 / 几何字段 / Skybox 文件存在性）、backgrounds 体量与孤儿。
输出 `tmp/bg-audit/REPORT.txt`。

## 复跑流程

```bash
python tools/swf-audit/swfscan.py -o tmp/bg-audit/scan_levels.json flashswf/levels
python tools/swf-audit/swfscan.py -o tmp/bg-audit/scan_bg.json flashswf/backgrounds flashswf/backgrounds/elements
grep -rhoE "[A-Za-z0-9_一-龥]+\.swf" data/ scripts/ flashswf/levels/*/DOMDocument.xml \
  | sort | uniq -c | sort -rn > tmp/bg-audit/swf_refs.txt
python tools/swf-audit/analyze.py
```
