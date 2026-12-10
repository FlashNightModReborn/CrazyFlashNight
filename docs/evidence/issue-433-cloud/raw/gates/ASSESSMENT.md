# #433 门禁收口裁决

基线：`674ea5d7213d72da167f55bb6ee930c4975fe793`；P7：`307ee8d2df3dfbf21ceb4f8b53bc91541eb3cc9c`。

本目录为云端 source/static/fixture 证据，不证明 Windows candidate、CS6/AVM1、物理端点、H1/H2 或正式发布。

| 门禁 | 本轮结果 | 裁决 |
|---|---|---|
| P7 contract | 红 | 34 个冻结路径中只有 `.gitattributes` 与 P7 不同；冻结基线同样不同，本次未改。精确基线 CLI 复现。 |
| contract.test | 红 | 精确基线重跑同样在 `sounds/zero.wav` 的 `pcm_or_ieee_float` / `pcm_s16le` 分类冲突处失败；未修改历史合同/测试。 |
| decoder lock / native build inputs | 绿 | 复用本轮原始日志。 |
| shipped generator / check / test | 环境阻断 | 精准补 tracked XML 后，三者均缺 ignored_source 的恢复库 DOMDocument.xml；不伪造输入、不下载完整音频库。 |
| qualification dependency generator / check | 绿 | 补齐19个被 sparse 省略的已跟踪 C#，纳入新AS2 suite、oracle和直接parser依赖，实际生成源闭包并复核。 |
| qualification runner | 部分通过，Windows前置阻断 | 前22项通过；真实Windows进程检查需要 SystemRoot/PowerShell，Linux在770行停止。 |
| observer / materializer / operator / assembler / dependency tests | 绿 | 分别26 / 8 / 12 / 6 / 5项通过。 |
| doc governance --doc-only | 基线红 | 本次architecture新增连续块已拆分修复；剩余workbench-ui-system.md的3行+1段超限，其bytes与冻结HEAD一致。 |

## 源闭包变更

仅更改现役 source dependency manifest，未改 runtime identity、旧验收收据或已编译SWF。相对旧清单的较大机械差异同时修正了基线已有陈旧绑定；具体新增/删除/变更路径见 `qualification-dependency-update-diff.json`。`scripts/asLoader.swf` 的实际bytes与冻结HEAD完全相同，新的AS2源码仍需本地真实CS6编译和suite执行。

`audio_bridge_v2.h` 不在该34路径freeze表中。候选 SourceSnapshot 256→264 字节扩展确实是本任务的新native接口改动，仍需native/managed一致构建与Windows运行资格；不得用旧H1、freeze对照或源测试替代新二进制及端点验证。

原始日志未被PASS摘要替代。总分类见 `assessment.json`；首次8门禁结果保留在 `results.json`，补跑见 `results-followup.json`、`results-final-source.json`。

父任务完成最后源码修改/暂存后，应再次运行 `node tools/audio-v2/update-qualification-dependencies.js` 和 `--check`，冻结最终源hash。

## 源闭包差异归因（已核冻结HEAD）

- 150条新增：146条路径在冻结HEAD已存在；4条为本单新文件（Portable `PlatformSurfaces.cs`、binder测试、JukeboxLifecycleTest、JS oracle）。
- 360条hash变化：336条当前文件与冻结HEAD一致，属于旧manifest既有陈旧绑定；24条当前源码确实不同于冻结HEAD。按另一独立维度，347条旧binding在冻结HEAD就已陈旧，包含11条本单又继续修改的文件，不能将两组相加。
- 8条删除：全部已不在冻结HEAD树中，0条为sparse漏检。逐路径裁决见 `qualification-dependency-baseline-classification.json`。
- 19条被sparse省略的已跟踪C#已经精准物化并纳入生成，不修改其内容。
