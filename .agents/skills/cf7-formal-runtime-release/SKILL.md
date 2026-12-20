---
name: cf7-formal-runtime-release
description: 执行已获授权的 CrazyFlashNight 正式 Runtime v2 发布，核对冻结来源、独立双签、当前父提交准入、部署审计及标准入口证据。仅候选构建、源码提交、文档或 Web/数据修改不自动触发 promotion；旧发布授权与接班材料不授予当前权限。
---

# 正式 Runtime 发布

从仓库根执行，按 [发布协议](../../../docs/runtime-build-reproducibility.md#release-protocol) 与 [验证正文](../../../agentsDoc/testing-details.md#runtime) 操作；身份、输入域与状态读取现役真源，不抄历史常量。

## 1. 核对范围并冻结输入

1. 确认本次授权的来源、接收检出、部署目标及业务验收边界；核对命中领域的前置验收/交付合同，通用 promotion 不豁免特定领域的人验前置。记录 HEAD、`git status --short`、`git worktree list --porcelain`；保留第三方修改与真实存档。
2. 若本批包含 AS2 真源或装载闭包变化，先合并真源，再按 [AS2 编译技能](../as2-flash-compile/SKILL.md) 核对实际编译归属与三份 asLoader 的一致性；禁止挑旧 SWF 覆盖已合并源码。运行本批命中的生成器与 `--check`，核对新增元数据的实际消费者。
3. 分清冻结来源 S、最新父提交 H、已部署状态 D 与发布提交 P。执行前核对 `tools/new-runtime-build-request.ps1`、`tools/invoke-runtime-github-build.ps1` 与 `tools/invoke-runtime-publication.ps1` 的现役参数和编排顺序，按协议生成 immutable request/tag；修改冻结源码或 policy 后须使用新请求与新证据，不重贴旧签名。
4. 短工作树、队列及 WebView2 缓存均用任务独占位置；同时核对 checkout 和解包/cache 的 UTF-16 路径预算。具体门以 [路径工具](../../../tools/path-budget/README.md) 为准，不抄历史机器的盘符和短目录配置。

## 2. 取得本轮有效证明

1. 从 request 指定的冻结来源取得本地注册不可导出 X509 与真实独立故障域 builder 的证明；核对同一 build identity、payload closure、不同 signer/faultDomain。不得复制密钥、伪造独立机或把本地候选当 quorum。
2. 按现役 policy 完成 production receipt。失败先按精确错误定位缺依赖、派生物陈旧、换行差异或输入域漏登；不以删用户缓存、缩减门或手工改回执求通过。涉及 policy 真源变更时补其反例并重建证据。
3. 新增治理/测试入口须核对 `config/build/runtime-inputs.v2.json` 的所属域及 Audit path/binding；不能因某文件名带测试就自行豁免。仅经源码证明的生成目录排除可进入 policy 修订。
4. GitHub 查询 EOF/网络中断先读回原 run ID、source 与 attempt，确认状态；沿 `tools/invoke-runtime-github-build.ps1 -ResumeRunId` 接续同一运行，不能把查询失败当构建失败重复派发。候选双签对账按 strict v2 调用 `tools/verify-runtime-consensus.ps1 -Staged`。子 PowerShell 使用真实工具链与 `-InputFormat None`；异常环境只在可解释的子进程范围修正，保留原失败证据。

## 3. 重准入、唯一写入与部署核验

1. main 前移时，以 `tools/runtime-release-admission.ps1` 对 exact H/D 的实际消费者差异重准入。兼容前移保留原候选与证明；未知或不兼容差异停止该候选晋升。需扩大产品范围时先明确新范围，不能盲 rebase 或退回 v1。
2. 沿 `tools/invoke-runtime-publication.ps1` 的现役编排进入唯一 promotion writer；只串行化最终快进与安装，保留 rollback。不得直接复制 candidate 到正式 `runtime/`。
3. 对部署提交 P 核对远端与 post-promotion Audit；`source-ahead` 且 `deploymentChanged=false` 只证明未改部署，不是发布成功。按机器真源验证正式 manifest/consensus、实际进程路径与闭包，不得用历史 promoted 回执证明当前部署。
4. 标准入口使用无 candidate selector 的根 bootstrap / 无参 `automation/start.ps1`。`--verify-only` 与 Audit 不代签业务旅程；只有实际复验的功能可记 `standard_entry_verified`。本地正式 runtime 更新不等于 Steam 公共发行。
5. 完整 Flash 游戏候选 E2E 依赖 AS2 `PathManager` 的允许基址白名单（`resources/`、`CrazyFlashNight/`、`flashNight/`）：主检出目录名为 `CrazyFlashNight` 或 `resources` 时可直接命中；另建隔离工作树跑完整游戏 smoke 时，叶目录须保持白名单名称（如 `<隔离目录>\resources`），否则任务数据会因资源基址回退而加载失败。纯构建及 Host/Web/AS2 自动门无此目录名限制。

## 4. 交付与清理

合并报告 source/deployment refs、request、identity/closure、双证明、policy、Audit、实际标准入口范围及未测项；若由收口流程调用则返回原收口步骤，独立发布任务按命中授权沿 [授权收口技能](../cfn-authorized-release-closeout/SKILL.md) 处理关单和本任务工作树/沙盒回收。先校验归档与回滚留存，再注销已完成临时树；仍供试玩、准入重试或恢复使用的候选保留并说明用途。
