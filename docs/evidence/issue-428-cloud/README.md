# #428 云端施工证据

冻结 main：`c996b530fba6a0ee99a791de185f9fa14d0db6b1`。这份证据证明生产源码的云端执行、静态闭包及原生验收准备，不证明 Windows/WebView2/AVM1 或真实存档验收。

总裁决见 [云端报告](../../reports/issue-428-cloud-preimplementation.md)，本地操作见 [R6 工单](../../reports/issue-428-native-acceptance.md)。
原始 stdout/stderr 以 `.txt` 原字节归档；SHA-256 见 [artifact-manifest.json](artifact-manifest.json)。日志内绝对路径属于本次云端环境，不是本地执行要求。
终端输出中的空行及行尾空白按原样保留；仅 raw/*.txt 不适用源码的行尾空白规则，生产代码和测试源码的 diff 检查未放宽。

## 索引

| 证据 | 内容 / 结果 |
|---|---|
| [environment.json](environment.json) | exact SDK / Node / OS、冻结身份、能力边界与 native unknown 阻断 |
| [closure-inventory.json](closure-inventory.json) | 7,833 文件范围、86 literal 命中、18 委托文件、原始文件 hash、六枪资格、配方/KShop 确定性扫描 |
| [candidate-source-manifest.json](candidate-source-manifest.json) | 候选变更源码/测试/配置逐文件 SHA-256；与基线组成待提交候选，不把未提交源码假称为 main |
| [compatibility-results.json](compatibility-results.json) | 六阶段真实 argv/cwd/开始结束时间/退出码；全部 exit=0，整体 passed=true |
| [corpus-summary.json](corpus-summary.json) | 动态 corpus hash、生产者身份、parity 计数、六个现役小数与20条合同行；完整227行按命令生成 |
| [counterexamples.json](counterexamples.json) | 基线34项 8绿26红；错误归一化35项 22绿13红；候选1012/1012，来自真实 TRX 统计 |
| [baseline-source-manifest.json](baseline-source-manifest.json) | 从冻结提交导出的生产源文件逐项 hash |
| [mutant-source-manifest.json](mutant-source-manifest.json) | 候选生产源副本 hash 与唯一错误写回变异；变异不进入候选生产文件 |
| [native-plan.json](native-plan.json) | 当前真源配方、资格元数据、受控夹具、输入 hash；明确 plan_only / NOT_RUN |
| [baseline-crafting-validator.json](baseline-crafting-validator.json) | 全局配方 identity 既有失败的独立冻结数据导出、命令和 exit=1 |
| [balance-verification-results.json](balance-verification-results.json) | 平衡工具真实命令/退出码，保留首次 typecheck 前置材料不足的记录 |
| [typecheck-preparation-results.json](typecheck-preparation-results.json) | 现役生成器准备两个临时报告后，canonical typecheck exit=0 |
| [shared-node-results.json](shared-node-results.json) | 第一轮共享 Node 验证；稀疏缺文件的 panel 测试失败已补齐输入后重跑通过，见最终日志 |

## 最终兼容门原始日志

| 日志 | 结果 |
|---|---|
| [gate-producer-web.txt](raw/gate-producer-web.txt) | 227 生产摘要 +20 数值合同行；三个真实 Web 消费者；54案例/164断言 |
| [gate-evidence-verifiers.txt](raw/gate-evidence-verifiers.txt) | 76/76；含两个消费者各自遍历全 corpus |
| [gate-crafting-runtime.txt](raw/gate-crafting-runtime.txt) | 43/43 |
| [gate-kshop-recovery.txt](raw/gate-kshop-recovery.txt) | 11/11 |
| [gate-native-preparation.txt](raw/gate-native-preparation.txt) | 22/22；合成数据与计划测试，不是原生 |
| [gate-host.txt](raw/gate-host.txt) | 1,012/1,012；0失败、0跳过；链接真实 C# 生产代码 |

本次最终命令（Linux，仓库根）：

```sh
node tools/run-balance-summary-compatibility.js \
  --dotnet /workspace/scratch/fe4b863e55fb/dotnet-sdk/dotnet \
  --output tmp/cfn428/final-compatibility
node tools/workbench-live-e2e/balance-summary/run-native.js \
  --plan-only --corpus tmp/cfn428/final-compatibility/consumer-corpus.json \
  --out tmp/cfn428/native-plan-final.json
```

门禁默认 cwd 指向自身仓库，输出只允许 tmp/ 或仓库外目录；缺依赖与任一步失败非零。Windows 使用本机 exact SDK，不能将这里的 Linux 路径照抄成可执行文件。

## 红灯与负向反证

- [host-baseline-red.txt](raw/host-baseline-red.txt)：两个定向测试的17数值行分别走共享消费者、实际 Crafting preview→commit。旧整数控制通过，小数/Float整数/新边界拒绝。没有把全部未知潜伏业务宣称为真实复现。
- [host-normalization-mutant.txt](raw/host-normalization-mutant.txt)：验证后错误 double 写回导致 Integer Token 变 Float；13项失败包含真实合成和独立 DeepEquals 反证。
- [web-baseline-replay.txt](raw/web-baseline-replay.txt)：加载冻结生产 JS，对相同真源 corpus 重放；KShop拒绝六把现役小数枪及全部20条小数合同夹具。
- [428-verifier-red.txt](raw/428-verifier-red.txt)：初版70测试对冻结真实函数，53通过/17失败。最终76项包含后来补充的边界和 corpus，不混算基线用例数。
- [428-verifier-baseline.txt](raw/428-verifier-baseline.txt)：旧 KShop 完整 closure 导入先失败；纯叶测试隔离未用依赖的原因，不构成该 closure 的 PASS。

复造 Host 基线时按 manifest 的完整仓库路径执行 `git show <冻结SHA>:<path>`，将 `launcher/src/` 之后的路径导出到临时源树，以相同测试工程的
`-p:CF7ProtocolSourceRoot=<临时绝对源目录>` 编译运行。完整 argv 在 counterexamples.json。
错误修法只把临时 helper 中 `input["weightLayers"].DeepClone()` 换成 `new JValue((double)input["weightLayers"])`；不要把此变异应用到正常候选。
该测试 project 每次重提取当前所选生产源的 owner/envelope 方法；基线和变异不通过修改正常工作树取得。

## 其他验证与既有失败

- [balance-typecheck.txt](raw/balance-typecheck.txt)：退出0；[balance-roundtrip.txt](raw/balance-roundtrip.txt)：110/110。
- [balance-sync.txt](raw/balance-sync.txt)、[balance-check.txt](raw/balance-check.txt)、[weapon-summary-parity.txt](raw/weapon-summary-parity.txt)：均退出0；保留 unresolved 的正常诊断，没有把其状态提升为 confirmed。
- [balance-test.txt](raw/balance-test.txt)：959通过/1失败；[baseline-monster-flags.txt](raw/baseline-monster-flags.txt)：冻结源码独立安装后22通过/1同样失败，default locale 排序与测试选择第一个 partial 的组合，未改相关源码。
- [crafting-identity-candidate.txt](raw/crafting-identity-candidate.txt) 与 [crafting-identity-baseline.txt](raw/crafting-identity-baseline.txt)：相同的进阶防具[90] identity 失败，均退出1；未使用 assign-missing 或修改数据。
- [panel-contracts.txt](raw/panel-contracts.txt)：73/73；[panel-contract-validator.txt](raw/panel-contract-validator.txt)：通过。
- 现有 Node 共享套件的原始 `test-*.txt` 日志保留在 raw/；Inventory93、KShop presenter50、primitives14、NPC15+23，以及 panel/character/stash/storage/quick 脚本均成功。
- [tooltip-host-build.txt](raw/tooltip-host-build.txt)：新增共享 helper 引用后的真实构建，0错误、12警告。
- [doc-governance.txt](raw/doc-governance.txt)：通过，保留历史链接债 warning；先前稀疏文件/旧commit对象不足已补齐，未弱化 validator。
- [browser-unavailable.txt](raw/browser-unavailable.txt)：真实 browser 启动失败。浏览器渲染与完整 Windows 套件留本地，不能记 PASS。
- [native-plan-only.txt](raw/native-plan-only.txt)、[428-r5-green.txt](raw/428-r5-green.txt)：计划生成成功与98纯测试；原生状态仍 NOT_RUN。

日期：六阶段最终运行的机器时间记录为 2026-12-07 16:12:23Z–16:12:42Z，即 Asia/Shanghai **2026-12-08 00:12:23–00:12:42**；耗时约18.5秒，属于本环境一次执行，不是跨机器性能承诺。
