# CFN-488 成长结算与过图升级

当前验收见 [Windows 本地结果](LOCAL_RESULTS.md)。下文保留云端交接时的版本、CI 和待验项，供对照。

## 云端候选交付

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

## 最终云端验证与身份

一键 runner 退出0；这表示本次候选门与既有失败归因通过，不表示所有历史门禁变绿。
[CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json) 保留原始运行报告；[SOURCE_BINDING.json](SOURCE_BINDING.json) 记录远端提交与受测源码的关系。
GitHub 连接器提交元数据与本地不同，但逐 blob 和完整 tree 均已核对相同；最终证据提交仅增加本目录文档，不改受测生产/测试字节。

| 验证 | 最终结果 |
|---|---:|
| 保存/读档/迁移/恢复守恒 | 310通过，0失败 |
| 固定角色 tuple 修复保护 | 16通过，0失败 |
| 成长、转场与生命周期真实函数体 | 32组通过，0失败 |
| SP战技/调试准入 | 54通过，0失败 |
| 设置 canonical/收据合同 | 26通过，0失败 |
| Web设置 runtime | 29通过，0失败 |
| 面板协议 | 13 domains / 65 commands；73/73测试 |
| 模块API / BOM | 9/9；1169个AS文件通过 |
| 资源ready / failure、初始化 / clean-unblock | 14 / 14 / 5 / 6通过 |
| 场景入口 / 写入检查器fixtures | 38 / 14通过 |
| 文本库存 | 100895文件；66680命中；缺失0、不可读0；11个压缩SWF扩展名别名另列 |

两个属性探针仍有既有 `CritResolver` 端口缺失；Save API仍为相同83项manifest错误，新增/删除调用为0。
文档守卫的一处活跃记忆断链已按冻结源码归因，保留退出1；KShop因缺少仓库Playwright与可用浏览器未执行。
真实 CS6/FP20、SOL、Host/WebView2及视觉仍未验，按接手单签收；本候选继续保持 Draft，Issue保持Open。

## PR首轮CI与原生构建阻塞

首轮候选 `29dade8208e32bb55eaa071a2e9b1315a05fb1b1` 的12项CI全部结束，10通过、2失败。
Windows Host编译暴露SettingsTask缺少 `System.Linq` / `CF7Launcher.Save` 两条using；已按最小范围补齐，并重新运行完整云端runner。
后续CI的编译/测试终态以PR后续回填与交付补充证据为准，不能沿用首轮被skip的完整Launcher回归作为通过证据。

AS2 ownership的唯一错误为 `scripts/asLoaderShared.swf missing owned class: org.flashNight.arki.unit.PlayerGrowthRules`。
这是本次新增源码尚未经过真实CS6编译产生的候选产物欠账，**不是既有基线失败**。现有SWF、审计脚本及workflow均未修改。
必须保持红门，待授权本地完成三包fresh编译与归属/尺寸/继承检查；不能删除catalog声明或修改守卫来变绿。
