---
name: save-authority-audit
description: 核对 CrazyFlashNight 存档和玩家物资事务的权威、隔离槽与失败恢复，选择对应现役回归。用于 SaveManager、SafeExit、库存、奖励、交易及其持久化消费者改动；只读 UI 展示不触发实写测试。
---

# 存档与玩家物资核对

从仓库根执行。先定位 [持久写合同](../../../agentsDoc/testing-details.md#save) 中命中的业务和真实 owner，追到资产更新、保存结果及消费端；不从 UI 投影推断落盘。

## 1. 建立隔离边界

- 生产 Launcher 的真实写入/E2E 使用现有 [cf7_harness](../../../tools/cf7-agent/README.md#agent-harness-mcp) 支持的专用 `cf7_agent_*` 槽与 clone guard，绑定本轮进程、候选和槽位。
- 存储组件探针使用该工具生成/校验的 `cf7_env_probe_<16hex>` 槽；它与生产 harness 的槽名、宿主和证据范围分别遵循各自入口。
- 真实玩家档只按现有授权作只读 seed；保留原字节和已有差异，不反向覆盖。新进程读回必须读取同一隔离槽。
- 覆盖成功、拒绝、部分完成、重复/迟到、重入、退出和重启恢复。未知写按该域 exact operation 查询对账；超时、关窗和换 session 都不能解除未决写。
- 沿现役业务合同核对 SafeExit 持久化栅栏、奖励暂存和容量结果；不要另造一套通用事务状态机。

## 2. 只选命中领域的回归

| 改动 | 入口 |
| --- | --- |
| SaveManager API / 存盘调用点 | `node tools/save-api-migration/check-callsites.js` |
| 上述调用点检查器或清单 | 再跑 `node tools/save-api-migration/test-callsites.js` |
| AS2 快照、原请求回执、断线对账及退出 | `powershell -NoProfile -InputFormat None -File scripts/run-save-storage-tests.ps1 -TimeoutSeconds 2600` |
| AS2 存档报文、转义或数值往返 | `powershell -NoProfile -InputFormat None -File scripts/run-archive-commit-wire-tests.ps1 -TimeoutSeconds 2600` |
| 玩家物资事务、奖励或 NPC 资产交互 | `powershell -NoProfile -InputFormat None -File scripts/run-player-asset-transaction-tests.ps1 -TimeoutSeconds 2600`。改动暂存容量、组包或写入开销时加 `-RunScale` |
| Host 存档、删除、换槽和旧档迁移 | `powershell -NoProfile -InputFormat None -File launcher/tests/run_tests.ps1 -Filter "FullyQualifiedName~JsonSaveStoreTests\|FullyQualifiedName~ArchiveTaskJsonTests\|FullyQualifiedName~LegacySaveImporterTests\|FullyQualifiedName~RetiredBookRunTests"` |
| C# 持久文件写入 | `powershell -NoProfile -InputFormat None -File launcher/tests/run_tests.ps1 -Filter "FullyQualifiedName~DurableFileWriterTests"` |

其他 C# 改动以命中测试类替换 `-Filter`；面板事务追加对应域的 Host/Web/AS2 验证。调用点扫描需要清单涉及的 XFL 真源，稀疏工作区先补齐这些输入；缺失输入不等于业务回归。

AS2 runner 的 `-SkipCompile` 仅证明静态部分。现役落盘用同一个隔离槽核对 Host 确认、JSON 当前版本和新进程准入的身份、版本及摘要。[旧 Flash 环境探针](../../../tools/save-storage/README.md) 仅覆盖 SharedObject 组件。正式交付的全量要求按 [验证矩阵](../../../agentsDoc/testing-guide.md#save) 执行。

## 3. 收口

比对隔离槽前后资产与持久结果，确认失败路径不丢失、不重复，恢复不覆盖第三方差异。只报告本轮实际验证范围；Node、Mock、真实 Flash、重启读回分别表述，不把 Linux 静态检查升级成实机通过。
