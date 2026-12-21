# CFN-532 研究包入口

先读 [REPORT.md](REPORT.md)。本目录只含前置研究和隔离工具，不安装或替换生产实现。主矩阵输出是无结算接触历史，不是命中率；真实结算、CS6/AVM1 与画面均为 NOT_RUN。

## 最短重放

交付时已验证 **Node.js 24.24.0** 及 Python 3（仅“一条命令”调度器使用）。脚本使用 Node 22+ 语法；其他 Node/V8 版本未验证逐字节数值一致性，若行哈希不同，先用已验证版本复跑。核心重放不需要 npm 安装、网络、`.git`、Flash 或游戏进程。完整源码包中的 `source/` 已带 99 份冻结输入，且保留仓库相对结构。

在源码包根目录执行：

```sh
python3 source/docs/reports/CFN-532/research/run-all.py --game-root ./source --out ./replay
```

在正常冻结仓库中亦可执行：

```sh
python3 docs/reports/CFN-532/research/run-all.py --game-root . --out /absolute/cfn532-results
```

结果包含 `main/pairs.jsonl`、`main/summary.json`、`main/worst.json`、`main/cases/`、事务/预算/复用 JSON 和总 receipt。完整矩阵应为 1,894 案、9,470 路线，行哈希：

```text
566662deeecacc18a1f8f4626975fdc7e5d8e4e174e5f31de98750210671df23
```

`run-all.py` 会先校验所有冻结输入，非零退出会停止；不会写游戏目录、编译或访问开发机。它不把已知候选缺陷当作工具退出失败：已知反向、丢失及安全反例是需要保留的研究结果。

## 单例及种子

源方法体重新生成受控站位：

```sh
node source/docs/reports/CFN-532/research/run.cjs --game-root /absolute/package/source --out /absolute/case --case E2/persistent/L/half5/seed1
```

精确重放已封存的 double 输入（避免缓存枪架再计算的约 1e-13 末位差异）：

```sh
node source/docs/reports/CFN-532/research/run.cjs --game-root /absolute/package/source --out /absolute/case --input results/main/cases/E1_cowboy_R_rifle_80_-70_low.json
```

其他最小用例的命令位于 `results/main/worst.json`。其中 `node research/run.cjs` 是从 `<source>/docs/reports/CFN-532` 执行的简写；`<frozen-source-root>` 指绝对 `source/` 路径，`<results>` 指绝对 `results/main/` 路径。从包根执行时，使用上方带 `source/docs/reports/CFN-532/` 的完整脚本路径。

`--seed <uint32>` 可覆盖散射 seed；`--partition challenge|holdout` 可选分区。普通种子 1–64；holdout 生成 seed 为 `0x532e5b17`，逐弹散射为 `0x532000+i`；事务及预算 seed 为 `1394627360`。原生算术壳检查 seed 为 `0x532cafe`。

候选/场景的首轮锁不随 holdout 结果调参。输出中的地图调用、出生、随机状态、接触新增/丢失均保留；只比 contact 总数不足以复核研究结论。

## 文件索引

| 路径 | 用途 |
|---|---|
| R0-independent-preregister.md / R0-independent-review.md | 先于工单末尾先验的建模与竞争解释 |
| R1-source-trace.md | 准备、变换、投射、队列、穿刺、事务与技能权威链 |
| PORT_REVIEW.md | 11 项端口纠偏、最终投影改点、采样相位与零散射镜像反例 |
| R4-PERFORMANCE.md | 每发/帧/组/单元成本、失效预算与复用代价 |
| NATIVE_HANDOFF.md / native/ | 隔离 CS6/AVM1 源码、操作与人验清单；原生未运行 |
| research/oracle.cjs | 独立有理数几何参照，55 项自测 |
| research/source-port.cjs / scenes.cjs | 冻结生产方法体适配及 E1–E5 输入 |
| research/candidates.cjs / replay.cjs / run.cjs | 4 候选、无结算回放与成对输出 |
| research/transactions.cjs / budget.cjs / reuse.cjs | 实际源事务、出生/续存及复用工具 |
| research/freeze-inputs.cjs / trace-inputs.cjs | 输入闭包观察、冻结与校验；重放不需要 Git |
| evidence/ | 输入/任务原文、紧凑汇总、分层、独立测试与两地重放证明 |
| 交付包 results/ | 完整 JSONL、24 个最小/极值快照、完整轨迹及执行 receipt |

本目录的源码相对链接按仓库布局解释；交付包的 `source/` 保留同一布局。版权/许可沿用冻结源码根目录的 LICENSE。

可选 `research/plot-witness.py` 仅将封存快照绘为离线几何图，需要 matplotlib；不属于核心重放依赖，不能当作实机截图。
