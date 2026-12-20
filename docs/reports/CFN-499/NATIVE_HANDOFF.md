# CFN-499 本地原生验收交接

本交接只完成候选验收。云端没有运行 Windows、CS6/FP20、真实 WebView2，也没有重编或替旧 SWF 签发兼容证明。本地入口复用现役 runner、CS6 publisher 和 Runtime v2；不晋升、不发布、不合并、不关闭 Issue。

冻结基线：`035a76f1eab3644a5ba6d23597b2da831c4aff5d`，tree `6d8340a672eac932eb857c1a27f31bbb678a362f`。实际执行须记录包含本候选与原生编译产物提交的 HEAD/tree，不能把冻结 main 的 SHA 当作后续编译输入。

## 1. 一次交给本地 agent 的任务

仅在已授权、有现役 Flash CS6 scheduled-task 绑定及 Runtime v2 锁定工具链的 Windows 工作副本执行。使用完整仓库。已有未知 Flash/editor/test-player、未决 compile marker、未知持久化操作均交由原 runner 拒绝；禁止强杀、删除 marker 或强行清理玩家数据来换取绿色结果。

在仓库根打开 PowerShell，先一次完成三阶段：

```powershell
$ErrorActionPreference = 'Stop'
$evidence = Join-Path (Get-Location) ('tmp/cfn499-native/local-' + [Guid]::NewGuid().ToString('N'))
& ./tools/cfn499/run-native.ps1 -EvidenceRoot $evidence
```

默认顺序为 **Host → Flash → Storage**。成功后只需审阅一次原生编译产物 diff，并按仓库已有产物提交流程正常提交，再继续 Candidate。失败时脚本在第一处失败停止，保留日志和原 runner 的所有权/不确定性证据；交付 `summary.json` 中的 exact blocker，不展开无关重构。

可只重跑已定位的失败阶段：

```powershell
& ./tools/cfn499/run-native.ps1 -Phase Host -EvidenceRoot $evidence
& ./tools/cfn499/run-native.ps1 -Phase Flash -EvidenceRoot $evidence
& ./tools/cfn499/run-native.ps1 -Phase Storage -EvidenceRoot $evidence
```

每次调用新建独立日志目录，既有失败不被覆盖。`storage-fixture.txt` 只保存本次明确新建的唯一 fixture 路径，不是事务状态或准入凭据。

## 2. 自动阶段与实际证据

| 阶段 | 复用入口 | 该阶段能证明什么 |
|---|---|---|
| Host | `launcher/tests/run_tests.ps1`，不设 Filter、不用 NoBuild | 完整 Windows Host 测试、仓库 exact SDK、串行 xUnit policy |
| Host / Runtime v2 | `tools/test-runtime-release-state.ps1`、`tools/test-runtime-release-consensus-v2.ps1`，均不设 Filter | Windows release-state 与双构建共识专项；只在自有临时 Git fixture 中演练，临时测试证书由现役脚本生成并清理，不晋升真实项目 |
| Host / Web | `tools/run-settings-panel-harness.js`、`tools/test-flash-storage-ui.js` | 生产 JS 的状态、乱序、失败分类；仍不等于真实 WebView2 |
| Flash / model | `scripts/run-settings-authority-model-tests.ps1` | 当前 AS2 authority 模型，实际 CS6 编译及本轮行为 trace |
| Flash / components | `scripts/run-settings-components-tests.ps1` | 真实 AS2 service 与协议负控；完整断言、fresh trace、compiler 0/0 |
| Flash / lifecycle | `scripts/run-character-build-production-lifecycle-tests.ps1` | 真实角色构筑、生产模板生命周期和 Exit 负控；领域输入为隔离 fixture |
| Flash / 三包 | `scripts/publish-asloader-modules.ps1 -ForceFull -QuitFlashAfterPublish` | 实际三包及原始 CS6 compile origin、输入绑定和 portable compatibility proof |
| Storage | `scripts/run-settings-storage-boundary-tests.ps1` | 已有 serial runner 内串 `run-save-storage-tests`、`run-reward-stash-tests`、`run-settings-sol-boundary-tests`，保留真实 raw flush terminal 与唯一自有 SOL |
| Candidate | `launcher/build-runtime-candidate.ps1`、`tools/validate-launcher-release-policy.ps1` | 不可变候选、现役 Runtime v2 完整 policy，以及实际 Core + 三 SWF + Web 的兼容性检查 |
| Candidate / cold recovery | `tools/settings-recovery-smoke/run-compatibility.js` | 独立进程读取真实自有 SOL，使用新/旧候选的实际 Core 与 Rust parser 进行冷恢复 |

生命周期成功后仅使用现役 `compile_test.ps1 -QuitOwnedTestHost` 退出已知测试宿主，再启动三包 publisher。Storage runner 自己验证 PID/start identity，并只在 native terminal 已知时结束自有 SOL 测试宿主。包装脚本没有 `Stop-Process`、进程名强杀、强制清理或新的 lease。

旧 storage/domain unit fixture 没有 Bootstrap，也没有完整 15 项设置/36 键表。`LegacySettingsAdmissionFixture` 仅在相应 suite 内 shadow singleton，`finally` 恢复；`settingsProtocolV2` 保持真实，一旦出现 metadata/authority 就委托原准入门。**这些旧 suite 不代替 SettingsAuthorityComponentTest 的真实协议负控。** `CharacterBuildExitTest` 由 Lifecycle 的外层 scope 覆盖，其既有 settings hold 负控不被覆盖。独立异步 `CharacterBuildCf6LoadoutTest` 未纳入本入口，不能因复用 fixture 方法而推定其获得适配或原生通过。

Windows packer daily 的 36 项需另行在 `tools/cf7-packer` 目录运行下列既有命令，并把完整输出归入同一证据根。包装脚本不安装或改写 npm 依赖；缺依赖时记录阻塞，沿仓库既有安装流程处理。

```powershell
npm test -- windows-daily-package.test.ts
```

## 3. 原生编译产物提交停点

Flash 阶段成功后审阅 `git status`、publisher 原始报告及实际文件散列。将本候选源代码、实际 publisher 产生的三包和 `scripts/asLoader.settings-compat.json` 按现有流程提交到独立分支；其他生成文件按现有 publisher 规则处理。不丢弃其他人的改动，不从旧包复制证明，不手工将 `state=uncompiled` 改成 `compiled`。

须一同绑定的产物：

- `scripts/asLoader.swf`
- `scripts/asLoaderShared.swf`
- `scripts/asLoaderLogic.swf`
- `scripts/asLoader.settings-compat.json`

portable proof 只能由现役 publisher 在核验本轮/可验证原始 CS6 输入及日志后产生。正式 checker 消费已冻结、tracked 的 publisher receipt，读取实际 Core 常量，核对实际三 SWF SHA、receipt 内的编译来源字段/输入摘要及当前 Web 消费者；它不重新读取工作站上的原始 CS6 日志。原始日志验证属于 publisher，日志本体仍须留在本地验收证据中。合同 JSON 或源码相同不能代签旧编译产物。

这个停点仅发生于本次原生候选施工。正常 source-ahead 提交继续遵循 Runtime v2 的已有规则；本入口不要求日常每个提交重编或晋升。

## 4. Candidate 与新→旧→新冷恢复

提交后，保持同一个 `$evidence`，传入现有、完整且只读使用的旧候选绝对路径。不能用源码目录冒充旧候选，也不能用新候选充当两端。

```powershell
# 由本地 agent 填入实际经过完整 runtime 验证的旧候选路径。
$olderCandidate = 'C:\path\to\existing-older-candidate'
& ./tools/cfn499/run-native.ps1 -Phase Candidate -EvidenceRoot $evidence `
    -OlderCandidateRoot $olderCandidate -BuilderId 'local-cfn499'
```

如跨 PowerShell 会话，重设 `$evidence` 为第一次运行输出的证据根目录。也可明确传入 `-FixturePath <本轮fixture.json>`；包装脚本不会搜索玩家槽，也不会猜测最近使用的存档。新候选默认放在 `tmp/runtime-candidates/v2/cfn499-<唯一运行号>`，不覆盖已有候选、不传 `ForceReplace`。

Candidate 在构建前要求干净且已提交的工作树、三个 tracked SWF 和 `compiled` proof。现役 policy 默认 `IdentityMode=Worktree`；其 `Get-Cf7RuntimeV2ReleaseTreeOid` 再次拒绝脏树，并取实际 `HEAD^{tree}`，因此正常产物提交后的 policy receipt 绑定该提交树。构建后执行完整现役 policy，再用 exact SDK 构建已有 recovery smoke。Cold matrix 的每个状态组合使用独立进程和独立 journal 副本，检查实际 receipt、allowed/mayWrite、原 SOL 前后 SHA 及原 journal 不变。

冷恢复矩阵包含：applied-unconfirmed exact、unknown exact、未知 receipt、confirmed exact、未来 journal schema、旧候选先读的未决状态，以及未来 receipt + 非规范正文的 parser 边界注入。最后一项明确是内存派生输入，不冒充真实 Flash flush。

`status=observed` 或进程退出 0 仅代表探针完成；既有 matrix 脚本会逐项判合同。旧候选返回 `incompatible` 时保留反例并标注该候选不可用于业务回滚，不修改预期、不删失败、不恢复旧写入口。**此脚本没有 promotion、release record 更新、正式部署或 Git 提交操作。**

## 5. 自动阶段之外的最小原生矩阵

以下用现役受支持的隔离测试/混搭方法执行，记录实际 exe/Core、三 SWF、Web 与 proof 的 SHA 和来源提交。各原始候选保持只读；不能在正式安装目录换文件，不能篡改 manifest 来绕过 runtime 完整性门。若完整性门拒绝了混搭，只能记为发布准入拒绝，不能据此声称已经验证运行中的 Bootstrap 负控。缺少可用隔离入口就记录该 exact blocker。

### 实际握手与普通写

先做当前 Host + 当前 SWF + 当前 Web 的正控：握手完整字段匹配，普通保存、设置 apply/save、奖励及合法上下文切换正常；真实持久确认才能声称保存成功。历史 Receipt、未决 journal 与 #488 合法累计溢出经验必须保真。

四行严格覆盖旧/新 Host × 旧/新 SWF 的 2×2 组合；每行绑定其实际 Web 版本，Web 交换单独记录。

| Host | SWF | 最小观察与写入边界 |
|---|---|---|
| 旧 | 旧 | 仅使用旧格式的唯一自有 fixture 建立旧行为基准；不授权它读取或改写新格式存档，不把该正控当作新档回退许可 |
| 旧 | 当前 | 当前 AS2 缺少有效 metadata 时撤销准入；普通 save 与物理 flush 不能借 legacy 路径通过，旧 pending/Receipt 不被抹掉 |
| 当前 | 旧 | 实际握手拒绝缺失/不兼容能力；拒绝发生在 preload/普通 save/reward/slot 写之前，自有 SOL 与 journal 不变 |
| 当前 | 当前 | 完整当前合同握手通过；设置与普通保存、奖励、合法切槽按预期运行，raw true/exact receipt 才能确认，失败/unknown/hold 不被弱化 |

Web 的两组补充不计入上述四格：

| Web 交换 | 最小观察 | 不可省略的负控 |
|---|---|---|
| 当前 Host + 当前 SWF + 旧 Web | 按实际字段、命令与已绑定 authority 判定兼容（现役与旧版 Web 请求体均携带 `v:1`，由 Host 转 `v:2` 发往 AS2） | 缺 `levelUpPolicy` 的 14 项写入、无对应未决操作的 save 及读取失败均不得取得写权或冒充保存成功；试听恢复失败与既有写锁保持可见 |
| 旧 Host + 旧 SWF + 当前 Web | 使用旧格式自有 fixture 观察真实旧回包与当前 UI | 无 operation root 的读取失败不伪装持久写未知，已有 unknown 不被刷新解除；只观测 UI 协议边界，不声称旧二进制已经获得当前普通写保护 |

若旧组件本身缺少可识别版本/能力，不为它添加测试专用生产豁免。记录其确切拒绝点，并将这组实际字节判为不支持部署。

### 真实配额、重启与错误语义

配额实写必须在可回收专用 Windows 用户/Flash 配置环境，或已验证 Host 与 Flash 实际读取同一独立 Roaming 路径的现有隔离环境。**唯一 SOL 槽隔离不等于 global/local settings 配额文件隔离。** 不能在玩家原件或日常配置上试写，也不能仅设置一个未经验证的 APPDATA 环境变量就宣称隔离成立。

| 原生检查 | 最小通过条件 |
|---|---|
| 缺失 / 格式损坏 / 合法 local / global fallback | 缺失可有明确默认；存在但不可解析显示 unknown；明确 local 不被独立 global 错误抹掉 |
| 余量不足 / 超限 / unlimited | 三者展示及写入结果分开；扫描用量只称估算，不冒充 Flash 实际仲裁 |
| 配额四档修改及重启 | 仅合成配置，未知属性值字节不变；Host 回读、独立 Flash 重启后的实际效果一致 |
| 双文件第二写失败 / 持久确认丢失 | `partial` 与 `unknown` 可识别；刷新只更新读取事实，不能把旧写结果改成成功；原件不被自动修复 |
| snapshot 失败与实际 apply/save 丢回包 | 前者保持 read failure；后者保持原 journal/hold 与 exact operation 查询，禁止重放业务 |
| audio cancel 部分恢复失败 | lease 保留，显示恢复未完成；不新建 persistent intent，不解除真实写 unknown |
| 自有 SOL 冷重启 | 独立新进程读回同一源 SHA/Receipt；cold-recovery probe 与完整 Flash UI 重启证据分开记录 |
| Idle→启动与 quota set 并发 | 复用现有 state lock；运行状态变化不能穿过准入检查后与配额写同时执行 |

209 B local 与 443 B global 玩家样本仅提供云端只读结构证据。测试仓库使用合成夹具，不提交、不分发原始设备偏好，不将该只读结果当作真实配额实写成功。

## 6. 交回的最小结果

交付一个原生证据根目录及当前分支/HEAD/tree，包含每步 `run.log`、`summary.json`、实际编译日志/proof、candidate policy receipt、owned fixture 路径及 cold matrix 报告。每个未跑项只写原因与下一条现役命令/所需隔离入口。完整游戏混搭与真实 quota/restart 的矩阵逐行填 `passed / blocked / not_run`，附实际字节和 trace；不能用“全部脚本绿色”覆盖未执行项。

如果阻塞，只回传第一处 exact blocker、实际 exit code 和对应日志路径；保留上游已完成证据。不得借此自动回滚/重签 receipt、解除 unknown、清理历史事务或提前关闭 #499。
