# Settings 候选冷读探针

本工具只在新建的随机测试目录创建 JSON，启动候选的完整性校验入口，再按步骤用独立进程加载候选自己的 Core 和依赖。不会读取玩家目录或启动游戏。主入口见 [CFN-499 原生验收](../cfn499/run-native.ps1) 的 Candidate 阶段。

## 单独复核

用仓库锁定的 SDK 构建 `dotnet build tools/settings-recovery-smoke/SettingsRecovery.Smoke.csproj -c Release`。输出目录须尚不存在，两个候选分别提供原始完整包。运行

```powershell
node tools/settings-recovery-smoke/run-compatibility.js $dotnet $newEvidencePath $currentCandidate $olderCandidate
```

只有单个候选时可显式以 `--current-only` 替代最后一项，成功只标记 `current_passed`。完整矩阵按新、旧、新，再按旧、新顺序检查同一份不可改动的测试文件。缺少 JSON 能力或观测不符合约定的旧候选标记 `incompatible` 并非零退出。运行或完整性校验失败会保留 `failed` 报告。任一失败均不可作为业务回滚依据。

## 证据范围

- 以 [设置合同](../../launcher/contracts/settings-authority.v2.json) 的固定向量构造测试角色，由当前候选的 JsonSaveStore.Create 写盘。独立解析磁盘原始 JSON，对照 ArchiveBootstrapTest 的 TTI Benelli M4 合成弹药、过填与已支付余量，再核对整个角色快照。冷读只允许确认当前配置 `cold_read_current`，不得认领旧操作。非规范缩放值只允许 `none`。换角色时确认、身份和会话均须重置。
- 未来或非整数回执版本先验证当前候选拒绝写入且无文件，再按 [Host 测试](../../launcher/tests/Save/SettingsRecoveryGateTests.cs) 的 SeedPriorVersion 写入隔离的既存文件，核对拒读原因。有效旧文件使用同一编码作为正对照。另测无文件与损坏文件。每个读进程启动前后核对 JSON 字节摘要，检查准入和缓存结果。
- 汇总位于 `report.json`，每个测试子目录保存逐进程日志、路径、PID、Core MVID 与摘要、候选元数据和准入结果。单次 `observed` 只记录观测，须查看汇总判定。原始 SOL 的单向导入由 Host 的 LegacySaveImporterTests 独立验证。CS6、UI 重启、真实游戏旅程与线上回滚仍需各自取证。
