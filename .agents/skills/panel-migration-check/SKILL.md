---
name: panel-migration-check
description: 沿 CrazyFlashNight 的 Web 命令、C# PanelHost 与 AS2 handler 核对面板迁移权威和最小验证。用于新增命令、改身份/事务/回执、打开关闭或退休旧入口；局部 CSS 和文案修改不触发。
---

# 跨层面板核对

从仓库根执行，按 [权威核心](../../../agentsDoc/as2-web-panel-migration.md#authority-core) 只读命中领域。协议登记读取 `launcher/contracts/panel-contracts.v2.json`，生产脚本入口读取 [Panel 注册表](../../../launcher/README.md#panel-registry)，不复制整份合同。

## 1. 闭合一次业务调用

- 从真实 opener 追到 Web cmd → C# action / dispatch → AS2 handler → response → 当前 consumer，列出本次新增或变化的边。
- 对照域内实际 session、panel instance、epoch、operation / lease 身份；确认旧实例、迟到和重复回包不能推进新实例。
- 保持 AS2 业务权威、Host 协议/身份边界和 Web 投影分工；preview、拒绝及未知结果不得伪装成成功写入。
- 打开关闭变化追 `PanelHostController`、`ResolvePanelCloseGameCommand` 与输入归还；资产变化追到持久化结果。DeliveryUnknown 只按该域 exact query/reconcile 恢复，不盲重放。
- 退休旧入口时搜索生产调用、Host dispatch、SWF 实例与 import；仅有 linkage 或 Mock 通过不足以证明可达性已经收敛。

## 2. 最小验证与扩展

先跑静态协议对账；协议登记或校验逻辑有改动时再跑其反例测试：

```sh
node tools/validate-panel-contracts.js
node tools/test-panel-contracts.js
```

该检查器没有 `--domain` 参数；反例测试会读取域内 XFL，稀疏工作区先补齐所需真源。面板脚本与 AS2 行为另选 [验证矩阵](../../../agentsDoc/testing-guide.md#cross-layer) 对应 focused runner；不把共享 fixture 当整条生产链证明。

C# 局部迭代沿用串行 runner 的 `-Filter`，按受影响测试类选择。以下仅用于关闭事务改动：

```powershell
powershell -NoProfile -InputFormat None -File launcher/tests/run_tests.ps1 -Filter "FullyQualifiedName~PanelCloseTransactionTests"
```

集成候选形成后补相邻消费端、该面板生产脚本闭包的 browser harness 和故障恢复；正式交付按既有矩阵执行全量。真实 opener / Host / Flash 链与视觉结果分开记录，Linux 静态通过不代签 Windows 行为。

输出只写调用链差异、已执行验证及仍缺的业务证据；不新增登记表、签字门或独立回执模板。
