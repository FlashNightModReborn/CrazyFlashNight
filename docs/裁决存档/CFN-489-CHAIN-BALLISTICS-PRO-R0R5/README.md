# CFN-489 联弹前置研究工具

`CFN-489-CHAIN-BALLISTICS-PRO-R0R5`，2026-12-20。Refs #489。

研究结论：[REPORT.md](REPORT.md)。开发机接手：[HANDOFF.md](HANDOFF.md)。本包只读游戏仓，默认不安装、不编译、不运行游戏。生产修复未验收，CS6/AVM1/FP20 全部 `NOT_RUN`。

## 最短复跑

需要 Python 3.10+、Git，以及包含以下冻结对象和源文件的 CrazyFlashNight 检出。主流程与单测仅用 Python 标准库。本轮执行 Python 3.12；Node 验证器另需 Node.js，可选图片导出另需 matplotlib。

```text
commit 933754b1384eb0bb07e77af3bb841c2828e565fe
tree   cae7209853c8cb1e0bd8c1b9415406b70ad7a606
```

从本包目录执行：

```bash
python3 -m unittest discover -s tests -v
python3 run.py --repo /path/to/CrazyFlashNight --out /path/to/cfn489-results
```

完整运行包括416主样本、E1散射种子1–256、生命周期、候选审计、变形/故意破坏对照以及两套性能测量。本轮完整运行约52秒；时长是共享云主机观察，不是承诺。`--skip-benchmark` 保留全部确定性验证，跳过计时；`--quick` 将合成留出96减为24、计时15轮减为7，**不是完整验收语料**。

```bash
python3 run.py --repo /path/to/CrazyFlashNight --out /path/to/replay-thin \
  --replay inputs/local-center-static-narrow.json
python3 run.py --repo /path/to/CrazyFlashNight --out /path/to/replay-gap \
  --replay inputs/local-center-moving-gap-phantom.json
```

重放支持三个明确格式：源码输入（`muzzle/target/D`）、规范化世界线（`births/targets`）、失败导出包装（`source_input/reference_input`）。`replay.json` 同时保存各模型逐步轨迹及差分。`failures.jsonl` 每行是可单独保存为JSON再传入 `--replay` 的完整输入；不要把整个JSONL当单个JSON传入。

原生载荷静态核验与独立数值核：

```bash
python3 native/check_payload.py --repo /path/to/CrazyFlashNight --out /path/to/native-static
node tools/verify_native_sweep.js --out /path/to/native-sweep-transpile.json
```

这两条不会启动CS6/Player。Node仅机械移除AS2类型标注后验证数值/排序逻辑，不验证AS2语法、AVM1或PowerShell。Windows 原生操作见 [native/README.md](native/README.md)，本轮未执行。

生成适于审阅的小表和可选图：

```bash
python3 tools/compact_results.py --results /path/to/cfn489-results --out /path/to/compact
python3 tools/plot_e1.py --results /path/to/cfn489-results --out /path/to/figures
```

## 文件与职责

| 位置 | 内容 |
|---|---|
| `run.py` | 总入口、冻结检查、差分/重放、负载计时、机器摘要 |
| `src/baseline.py` | 对象纵向源路径标量转写，真实计划/随机、局部Z与扫中心对照 |
| `src/reference.py` | 独立逐单元连续世界线参考、地图终点 |
| `src/candidates.py` | 同射线出生索引、X扫掠索引、被否决密度对照 |
| `src/lifecycle.py` | E3有限退场、E4可达性与独立预算策略 |
| `src/scenarios.py` | 固定探索/留出/变形/性能语料 |
| `src/differential.py` | 身份、enter/exit、数量、时间并集与分母报告 |
| `src/horizontal.py` | 横向计数、存速曲线、分发差异的明确范围对照 |
| `src/metadata.py`、`performance.py`、`candidate_audit.py` | 输入指纹、配方、测时、散射与密度反证 |
| `tests/` | 44项单元验证，含随机独立参考对照和故意破坏控制 |
| `inputs/` | 两个最小失败输入；其他完整语料由生成器重建 |
| `native/` | 三个AS2类、模板、PS包装、源manifest、NOT_RUN回执、静态检查 |
| `tools/` | 本研究的离线导出/数值核辅助工具，不是游戏仓生产tools |
| `notes/` | 基线、候选、生命周期、独立审阅、原生静态审阅 |
| `evidence/compact/` | 汇总JSON、配方与输入身份、分层/成本CSV、E1–E4 |
| `evidence/` | 44测试日志、可携带性、CLI重放、原生静态与Node数值核回执 |
| `results/final/` | 完整来源/合成输入、逐行差分、335条失败、逐帧轨迹、全部计时样本，仅在完整证据ZIP内附带；可重建 |

## 怎样读摘要

`PASS_OFFLINE_RESEARCH` 表示当前模型/工具内没有意外失败。335条失败是已知不合格中心代理的反例导出，不是候选漏掉的异常。416主样本不包括额外256种子审计或768随机单测；这些集合存在概念重叠，不汇总为玩家样本量。

`null/NOT_COMPARABLE` 表示 group-query 不能与逐颗接触计数换算；`UNOBSERVED` 表示没有观测；`NOT_RUN` 表示没有执行目标运行时。原生模板是回执格式，不能用它填“PASS”。源影子几何不消费预算，候选也没有接入真实HP/事件，因此不能从几何零差异推出玩法或数值无回归。

`inputs.json` 同时记录冻结基线和实际检出HEAD/tree。研究材料的文档提交可使HEAD不同，但关键输入必须仍与冻结blob一致；工具拒绝静默建模其他源码版本。完整的40项原生输入采用明确CRLF→LF规则，便于Windows检出，其他字节不放宽。

## 可携带性与归属

已经在两个独立检出位置、工具含空格路径、不同cwd执行；八份核心结果逐字节相同。第二个临时worktree已清理。输出目录可自由放仓外，工具不依赖本机绝对路径。

本轮候选分支只归档 `docs/裁决存档/CFN-489-CHAIN-BALLISTICS-PRO-R0R5/`，不挂进生产工具、测试选择器、CI或启动流程。未来若长期维护，应迁入独立研究仓；本轮不创建新的仓库或新的发布门。源码包内不含游戏资产/二进制，需要显式指向游戏检出。

本工具按定义接受有限数值和正尺寸输入，不作为不可信配置的通用解析器；NaN/Infinity、动态变形碰撞盒、任意曲线轨迹及真实地图资产不在当前参考合同内。
