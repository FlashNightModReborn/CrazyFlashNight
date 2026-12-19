# CFN-499 云端候选：设置协议、产物准入与 SOL 过渡层

工单：[CFN-499-SETTINGS-COMPAT-PRO-R0R6](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/499#issuecomment-7864226434)。

**状态：已施工的云端候选；真实 CS6、Windows 原生验收和正式发布尚未签收。** 保持 Issue 开启，禁止将本报告作为 promotion 或旧版本回退授权。

冻结领取时远端 main：`035a76f1eab3644a5ba6d23597b2da831c4aff5d`；tree：`6d8340a672eac932eb857c1a27f31bbb678a362f`。独立分支：`codex/cfn-499-settings-compat-pro-r0r6`。没有基于其他未合并候选施工。

## 1. 反证与裁决

### 冻结事实修正

领取时正式 Runtime v2 consensus 已指向 source commit `9ea33af4e9e16ba98a0842d5277d3ce5c71c88a5`，build identity 为 `4C9764D40D4D6F0DF32A4B45AE321852D748BF794D626BD1B3390087147CF20D`。因此，早先“正式 runtime 仍停留在只接受 14 项的旧包”不能继续当作当前事实。历史 #488/#490 的混搭结果仍用于证明兼容风险，不能代替领取基线。

冻结 Core 的真实 SHA256 为 `0a304843b126044fbb3fced9043e2bc827a40dcd7f2b30c4d42bd65af0f23077`。将该 PE 放入当前能力的测试夹具时，新门按实际 PE 常量拒绝，不能靠当前 JSON 代签。该反例的 Core 是原产物，其他夹具是显式 synthetic，不能称作 CS6 混搭实测。

### 玩家原件不能解释成损坏

直接链接候选生产读取器，对两份原件只读解析；前后 SHA256 相同。没有 Set、修复、覆盖或上传原字节。

| 原件 | 文件 / body | 内部名称 | 结构结果 | SHA256 |
|---|---|---|---|---|
| local | 209 / 203 B | `local/settings` | 11 属性，`klimit=-2` | `62d101413b9bcb115af48b802592d40b5a634731c86b8adca74a9efee2e8a82f` |
| global | 443 / 437 B | `settings` | 17 属性，`defaultklimit=100`，`domains.local` 为 AMF Boolean | `e28ca5f53459849a717f720ee81e403cf3e1361b13096d8bdd3905f4f72a610e` |

历史 `local_body_length_mismatch` 没有在这两份完整原件上复现。并发读取/瞬态文件是可能解释，证据不足以裁定。候选保留严格长度检查，最多三次即时重采样；不放宽格式，也不将读取失败伪装成 100 KB 已确认配额。

### 普通保存并不随设置页只读而安全

冻结 `SaveManager` 的真实方法可复现：缺失握手元数据会进入 legacy readonly，但 `settingsWriteAllowed()` 返回 true。维护者历史日志也记录了设置失败后另一次普通保存 `flush=true`。这两条分别证明代码缺口与真实风险场景，不把不同时刻日志强行解释成同一事务。

新候选默认拒写，在 Bootstrap 双向确认前禁止 preload、普通保存、迁移、奖励提交、删档与换槽。重握手先撤权，不销毁旧 authority/receipt/未决操作。同槽位旧 authority 不能跨 context、owner、origin 或 epoch 被重新启用。

独立复核进一步发现：只拦 `flush()` 仍可能先污染 `so.data`。候选在 pack/getSO、奖励 clone、曝光前 hook 之后复核准入。已经曝光后的异常仍保留 dirty/未决语义；没有声称“拒绝显式 flush 就绝不可能落盘”，更不会为撤权回滚曾经结果未知的奖励。

## 2. 所有权与实现范围

| 责任 | 复用的现役 owner | 本次增量 |
|---|---|---|
| 设置合同 | `launcher/contracts/settings-authority.v2.json` 与现有生成器 | 生成五类 schema 常量和语义 fingerprint，消除 Host/AS2 手写漂移 |
| 启动准入 | `GameLaunchFlow`、`通信_fs_bootstrap.as` | 在存档快照/prewarm hold/读档之前双向核对；不兼容明确 `protocol_mismatch` |
| 存档与奖励 | `SaveManager`、`SettingsAuthority` | 普通写同门、重握手撤权、exact authority 所有权、曝光前重入复核 |
| 设置事务 | `SettingsTask`、既有 journal/tracker/recovery | 区分只读失败、协议错误、音量租约、已派发持久写未知 |
| Web 状态 | 原 settings reducer / Bootstrap quota UI | 失败 snapshot 不冒充成功；rootless 查询不伪造事务；旧回包不能抹写结果 |
| 编译来源 | 现役 asLoader publisher / artifact set | 从已验证的真实编译来源导出三包 portable receipt |
| 发行准入 | Runtime v2 policy / promotion / packer | 同一 actual-artifact 门核 Core、三包、原冻结源、松散 Web |
| SOL 过渡层 | `FlashLocalStorageSettings` | 严格格式、重复键拒绝、有限重采样、partial/unknown、现有 Idle 锁贯穿写入 |

没有新增设置事务框架、全局 ABI 平台、告警状态机、后台轮询、机器人通知、Rust SOL 合并或存档迁移。没有改变 #488 经验计算、成长策略或历史 canonical 编码。

### Live 与历史数据分开处理

- Live 必须完整当前 15 项，并精确匹配 protocol/canonical/receipt/digest/key schema 与 fingerprint。字段次序变化而版本忘记增加，也会被 fingerprint 拒绝。
- 历史 14 项 canonical、旧 receipt/digest schema=1 和原摘要字节仍可冷读核验；不重签、不猜测确认。
- 读档补默认后投影发生变化，仍须沿原事务正规保存；不能借默认迁移、snapshot、关窗或重握手解除旧 Unknown。
- 只读 snapshot/reconcile 失败为 `read_failed/read_timeout` 等。真正派发的 apply/save 遇 timeout、坏包或协议错配，继续 journal Unknown + hold。
- preview/cancel 的恢复不确定性归现役 audio lease；半恢复保留可见重试，无 lease 的 cancel 幂等成功。

## 3. 发布准入与成本

`scripts/asLoader.settings-compat.json` 当前明确为 **uncompiled 占位**，无任何 SHA 或能力签收。云端没有修改三个 SWF，也没有生成可用于正式准入的虚假编译证明。

真实 CS6 publisher 在同一冻结输入中识别 schema/bootstrap 的唯一 compiled owner，核原编译日志、effective-inputs identity 与三包 SHA 后导出 receipt。历史 origin 缺少新绑定时必须正常重编；不从当前源码补签旧包。正式门读取实际 Core PE literal、实际三包、冻结 receipt 和冻结 schema/bootstrap LF 哈希；松散 Web 从入口页和 settings lazy registry推导。正式门消费已经冻结的 publisher receipt，不另行读取工作站上的原始日志。

相同语义的 LF/CRLF checkout 不导致误报。普通 Web 更新只需交付 Web 与该冻结源一致；普通 AS2/data 改动不要求 Core 重编。packer 的工作区与历史 tag 路径分别绑定各自实际选定的冻结源，不拿当前 checkout 为旧 tag 代签。

日常 source-ahead 路径仍只读 diff、`exit 0`，不读取/重哈希二进制。只有相关兼容输入变更增加一条 `protocolCompat=pending_promotion` 提示。正式 policy、promotion 和最终包边界才运行实际产物门，原双签/闭包/冻结源到 publication parent 漂移约束继续保留。

冻结三包合计 8,023,771 B，Core 7,949,312 B；当前 Web 派生闭包 51 项、约 1.2 MB。正式门新增工作是有界的四个产物哈希、PE metadata 和相关 Web 文本检查，不启动 Flash、不调用全仓编译。已构建小夹具上含 dotnet 启动的一次门检为 0.4015 s，扫描 6,985 B，不能外推为实际 Windows/CS6 发布耗时；精确 source-ahead 分支两种 diff 均 exit 0、payload reads 0、verifier 0。

## 4. 回归证据与限制

统一可重跑入口：`python tools/cfn499/run-cloud.py`，本轮 **16/16 门通过**。须有 Node >=24、.NET 10 与冻结 #499/#488 两个 Git 对象。输出默认位于 ignored `tmp/cfn499-cloud`；有失败就返回非零，不用 skipped tests 冒充通过。精确日志哈希、源输入散列与边界见 [CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json)。

| 门 | 已证范围 |
|---|---|
| 协议/写准入 19 例 | 直接执行生产 AS2 方法的 Node 源级反例，含 baseline 缺口与 pack/clone 撤权；不是 AVM1 |
| 合同生成 4 例 | 真实生成器：当前输出、格式稳定、同版本字段次序漂移、缺字段拒绝 |
| Semantics portable 118 例 | 真实 SettingsTask/canonical/parser/journal/recovery 与现役测试；包括能力矩阵，边界仅替换未用原生依赖 |
| 设置 Web 33 例 + read counterexample 10 例 | 生产 JS/AS2 源执行；冻结 main 五个缺陷逐项复现及消除 |
| Quota portable 36 例 + quota Web 11 例 | 生产读取/写入器与临时文件；重复属性先复现后修复；不等于 Windows 文件共享或 Flash 配额行为 |
| #488 save conservation 310 例、settings contract 26 例 | 保留合法溢出经验与历史格式回归；真实生产 AS2 源执行，不代签新进程读回 |
| 实际产物门与 publisher 22 例、packer 24 例 | 实际编译的 managed PE 与显式 synthetic SWF/log fixture；真实 frozen Core 额外负控；不是 CS6 证据 |
| Launcher 与全部测试源码交叉编译 | Linux .NET 10 编译 Windows 目标，均 0 errors；生产 49 warnings、测试构建 158 warnings，不等于 Windows 全量测试执行或可发布 candidate |
| 全仓 panel contract | 13 域、65 命令、源检查通过 |
| panel contract 负控 73 例、KShop recovery 11 例 | 现役跨域静态门与相邻恢复状态回归 |
| AS2 BOM、diff | 修改 `.as` 恰好一个 UTF-8 BOM，diff 无空白错误 |

以下保持未签收：真实 CS6 Compiler 0/0、FP20/AVM1、WebView2/socket 完整生命周期、Windows 文件共享、真实配额修改后重启、生效的三包+Core四方向混搭、现场玩家体验、正式 promotion。

真实浏览器安装被网络 403 阻断，现有 `/usr/bin/chromium` 只有 wrapper；没有把 Node VM 当浏览器测试。Windows 专用 Runtime v2 全套 PowerShell fixture 在 Linux 路径语义处阻断；修改脚本已做 AST 检查，source-ahead 分支另有 source-level 执行证据。Windows daily package 的 36 项在 Linux 明确 skip，须原生执行。没有放松 Windows 生产路径校验以让云端变绿。

全仓玩家文案门仍有冻结 main 已存在的 `launcher/web/modules/arena/arena-custom-editor.js:1487` “参数写入失败”一处；该文件未修改，错误保持可见。完整测试源码交叉编译还报告已有区域的编译/分析器警告，日志保留，不称为零警告构建。

旧 storage/domain AS2 单元 suite 原本没有 Bootstrap，新增 test-only scoped helper，仅在没有 metadata/authority 时隔离其存储测试前提，`finally` 恢复实例方法。任何已有 hold/authority 委托真实门；没有生产 bypass。七个旧 suite 不计入协议集成证明。独立异步 Cf6 loadout suite 未扩大适配范围。

## 5. R0–R6 与 D1–D9 收口

| 阶段 | 交付与状态 |
|---|---|
| R0 | 冻结 SHA/tree、原件结构/哈希、现役 consensus、owner 普查、历史证据纠偏与负控 |
| R1 | 合同生成、双向握手、普通写与重入安全准入实际施工 |
| R2 | publisher 来源绑定、实际产物统一门、source-ahead低噪声与现役调用接线 |
| R3 | 读写副作用错误语义、旧事务保护、音量恢复与 Web 状态实际施工 |
| R4 | SOL 有界读取、严格原件/未知属性保护、重复键拒绝、partial/unknown、Idle 原子互斥 |
| R5 | production-linked portable/源执行、baseline负控、必要旧回归、交叉编译、成本和未证边界 |
| R6 | 独立分支与 Draft PR、Issue 回填、Library 证据与[本地原生入口](NATIVE_HANDOFF.md)；Issue 保持开启 |

D1/D8：无未授权开发机、无不可信指令执行、无公开原始 SOL；D2/D3：复用所有权且保留 SOL 整体退役能力；D4/D5：历史 receipt/Unknown/经验保全与严格文件/进程准入；D6/D7：source-ahead 通过、实际产物门、无 SWF 手改或新热路径轮询；D9：仅云端候选，不合并、不发布、不关闭。

### 接手与关闭条件

本地 agent 从 `tools/cfn499/run-native.ps1` 与 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md) 接手，复用现役编译、测试、owned SOL 和 Runtime v2 candidate 入口。编译三包及来源 receipt 后正常提交，再冻结候选；不能把未提交 proof 或当前 JSON 填进旧包。

至少完成：新/旧 Host × 新/旧 SWF 的兼容裁决，旧 receipt/未决事务与 #488 溢出经验守恒，真实配额失败与重启读回，候选设置/普通存档/退出体验。发布仍需另外授权的 Runtime v2 路径。Issue 关闭须原生与现场验收签收，不能仅凭本 PR 通过云端门。

回退策略是停止部署或回退本候选源码，保留玩家原件和 journal；不得为恢复设置页而让旧 Host 载入含合法溢出经验的新档，也不得把历史备份反向覆盖已有玩家差异。
