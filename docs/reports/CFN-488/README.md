# CFN-488 云端候选交付

工单：`CFN-488-GROWTH-LIFECYCLE-PRO-R0R6`。
冻结 main：`9ea2a04af6b508eedc337e793954f28b1d137cc8`；tree：`6c9e4c4e1037eceebf1fdecc548d3a5e85733341`。
候选分支：`codex/cfn-488-growth-lifecycle-pro-r0r6`。本目录不授予合并、正式发布或关闭 Issue 的权限。

## 交付范围

- [AUDIT.md](AUDIT.md)：全量文本扫描口径、成长入口/消费者台账、XFL 可达性排除、模式/生命周期证据。
- [ADR.md](ADR.md)：XP/Lv/SP 不变量、策略矩阵、收益方案 B、恢复收益、设置兼容与回退裁决。
- `CLOUD_EVIDENCE.json`：冻结输入、逐门退出码、源散列、实际通过数量和既有失败分类；由一键 runner 生成。
- [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)：精确构建闭包、focused命令、约一小时验收与超时待验清单。

```bash
python3 tools/cfn488/run-cloud.py --output tmp/cfn488-cloud
```

runner 执行真实生产函数体测试、旧源码负控、故障注入、数值对照、全量文本库存、设置/模块/BOM/文档守卫及既有门的基线比较。
完整日志、扫描逐行台账和测试JSON在输出目录；不提交数十万行可重建中间证据，不复制仓库或真实存档。
独立交付ZIP携带这份完整输出与候选补丁。Node/内存端口不是 AVM1、真实 SharedObject 或 Host 原生执行。

## R0–R6 / D1–D9 对照

| 阶段/约束 | 候选交付及界限 |
|---|---|
| R0 / D1、D8 | 最新 main 冻结、#448/现役合同复核、同范围独立扫描与源身份；未使用其他候选或开发机 |
| R1 / D4 | 取消 XP 区间裁剪，数值域准入，Protocol2/旧迁移/forced repair保护；修复器固定 tuple不得splice |
| R2 / D2、D3 | 纯计算规则合并，Task/Gym仍各自事务，固定节点保留；有效等级只影响击杀收益 |
| R3 / D5、D6 | 成功清场后事实提交，资源/候选/身份双重检查，旧成长不治疗新体；不复活或重绑Buff |
| R4 / D7 | SettingsAuthority v2复用，15项canonical及旧14收据兼容，HUD只裁显示，模块/BOM闭包 |
| R5 / D8 | 可重跑真实函数体及负控、tracked原生测试与既有失败对照；原生未跑明确保留 |
| R6 / D9 | 独立候选、Draft PR、issue回填、验收与回退条件；不合并、不正式发布、不提前关闭 |

## 三条直接证伪

1. 原 reader：Lv40/XP40,000,000 → 33,280,500，损失6,719,500；候选完整往返保留。
2. 原修复器：角色数组前部损坏值被splice，XP列变成身高175；候选固定tuple转人工处理，嵌套清理能力保留。
3. 原 SP 战技：许可回调已经消费30后仍用入口SP50减10，最终40而不是10；候选重读余额/费用，首写前标脏。

合法溢出、低XP高等级、独立SP、默认即时、特殊cap和取消/未知保存的语义均单独验证。
待原生签收之前，交付状态只可写“云端候选已验证；原生待验”，不能写“#488已完成上线”。
