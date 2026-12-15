# 文档治理规则

**文档角色**：文档治理 canonical doc。
**最后核对代码基线**：commit `258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01，核对巡检模式与文档读取边界）。

## 1. 文档分层

| 层级 | 文件 | 角色 |
|------|------|------|
| 顶层路由 | `AGENTS.md` | 硬约束、任务路由、文档地图 |
| 人类总览 | `README.md` | 项目总览与快速开始 |
| 主题合同 | `agentsDoc/*` | 当前权威；`testing-guide.md` 选择验证，`testing-details.md` 给完整执行与恢复条件 |
| 子系统真源 | `launcher/README.md` 等 | 稳定架构、源码职责、机器注册表及专题索引 |
| 评估与证据 | `docs/*` | ADR、调查与历史证据；历史收据进 `docs/archive/` |
| 受限记忆 | `.workbuddy/memory/MEMORY.md` | 当前导航与有来源的术语提示 |
| 按需操作 | `.agents/skills/*/SKILL.md` | 可复用多步操作，只引用既有合同；按任务读取 |

## 2. 角色边界

- 同一事实只有一个 canonical；入口只给条件、链接与停止位置，不复制深文档正文。
- 验证矩阵决定「验什么、何时扩展」，完整 runner、前置与恢复条件归 `testing-details.md`。
- `human-care.md` 约束流程与人工负担，不产生状态、schema、receipt、acceptance 或发布门。
- 新流程须说明减少的决策不确定性、不能自动化的原因及净收益；不能证明就不新增。
- 时长、revision 与 token 指标只触发删减，不成为人工确认的合规对象。

<a id="agent-memory"></a>
### 受限记忆与历史证据

`.workbuddy/memory/MEMORY.md` 受 §7 字节预算硬门约束，只保留权威链接和必要术语，不存业务规则、编译协议、动态参数或全局授权。
日期日志、topics 与参考脚本退出 Git 索引；`.gitignore` 不会取消已有跟踪，工具自动加载须有实际证据。
历史“用户要求”“实测通过”只作线索，不授予当前权限或证明新基线。唯一知识先核源码、范围与证据，再按
[归属表](self-optimization.md#3-归档目标)沉入既有 canonical 或 `.agents/skills/`（禁止将项目通用 Skill 仅留在单机私有目录）；临时进度留在宿主会话。
活跃入口的链接、锚点、明确编译命令与别名表由巡检器核对；不确定语法只警告，历史错误命令用引用块标明。

<a id="optional-research-artifacts"></a>
### 研究工具与证据归属

`tools/` 保留随游戏启动、编译、生成、校验或打包所需工具与输入。迁出前核对现役消费者及旧证据定位。
专项可复跑工具优先进入独立仓，显式接受游戏仓路径和输出目录；在两个检出位置验证可携带性，运行时结论在目标运行时复跑。
`.workbuddy-ai/`、`tmp/` 与实验工作目录存会话进度、可重建缓存和中间物；持久决策归 `docs/`，原始裁决可归 `docs/裁决存档/`。
必要大样本按需归档，记录生成命令、输入版本、逐件哈希和用途；提交前核对暂存区，不把本机工作量变成发布门。
参考 [RNG 研究仓](https://github.com/FlashNightModReborn/rng-research)及其 [固定样本归档](https://github.com/FlashNightModReborn/rng-research/releases/tag/issue270-v1)。

## 3. 高变动文档基线规则

以下文档须标注“最后核对代码基线：commit ...”：`AGENTS.md`、`agentsDoc/` 下的 architecture、testing-guide、
testing-details、as2-web-panel-migration、workbench-ui-system、agent-harness、human-care、documentation-governance、self-optimization，
以及 `docs/tech-stack-rationalization.md`。`launcher/README.md` 的源码职责、构建/候选/发布、测试入口、Panel/minigame 各节分别标注。
仅当对应真源实质变化且已复核时推进该节基线；文档整理保留最后核对的代码身份，不用修改日期或无关新提交替代。

## 4. 维护触发器

- 路径、入口、协议/schema、测试/构建链、依赖前置或栈职责变化：同步受影响的 canonical 与入口。
- UI 迁移范围、消费者、估算或交付证据实质变化：在自然收口更新 §6 的唯一台账，不要求逐调用或 WIP 填表。
- Launcher 配置/环境覆盖、偏好 key、Core/Bootstrap CLI、Bootstrap cmd、测试分区或 Panel/final module 变化：同步 README 机器注册表。
- 正式 runtime consensus/manifest 或列车变化：更新机器清单及 `docs/runtime-build-reproducibility.md`；README 仅链接真源。
- 稳定玩家包或玩家可见功能列车收口：同批更新版本页、series-index、玩家 version-history 与视频提纲；稳定包补 release-boundaries。
  WIP 可合并登记；字段与证据见 [版本考古维护规范](../docs/version-archaeology/README.md)。

- 装备生命周期 `.as` 增删：同步 `asLoaderManifest/frame37.as` 与装备函数目录 README；执行 assemble、`--check`、BOM 与覆盖校验，再由 CS6 重编。
  精确命令见 [装备函数目录](../scripts/逻辑/装备函数/README.md)；`BOOT_SOURCES` 是 live 顶层输入唯一清单，不另建平行 manifest。
- 武器/技能平衡参数、工作簿、判据或工具公式变化：同步 [平衡记录设计](../tools/cf7-balance-tool/docs/agent-balance-record-design.md)；
  判据变化同时更新 [规则书](../tools/cf7-balance-tool/docs/weapon-balance-rulebook.md)，执行其验证矩阵。
  strict v1 的 `balance-sync --check` / `balance-check` 不替代工作簿、证据或 AS2/Web 展示核对。

## 5. 回流保护

日常文档只写当前真相。旧项目概述、运行态/版本/路径/测试入口，以及回流到 README 的发布收据、动态计数与事故时间线，由巡检器和审阅拦截。

## 6. 更新策略

### 先改真源，再同步入口

事实变化先改 canonical，再调整 `AGENTS.md` 路由与 `README.md` 总览；调用方只写命中条件与目标章节。

### 文档替换优于并存

失真叙述直接替换；历史依据移入归档并留链接。迁移时保留外部锚点，修正相对路径，不把活跃合同当收据移走。

### 可变事实链接到机器真源

身份、闭包、文件大小、注册表及测试分区由机器文件/代码拥有；文档只保留受校验摘要或 registry。

### 长期 UI 迁移计划

[剩余迁移台账](../docs/AS2-UI迁移剩余清单与难度评估-2026-09-12.md)是范围、交付包、估算与下一步的唯一汇总；协议及验收归对应合同。
保留旧 ID 与去向，不复用或重复计价；源码、候选、人验、promotion 和正式入口复验分别记录，不折算完成率。
选包、候选或阶段收口时合并更新状态、下一步、证据与共享写入范围；仅有可靠记录才填投入，并与等待分开。缺项由 Agent 补查。
证据 JSON 是绑定输入的历史快照；新事实补必要来源，不为记账全仓重扫、重编或覆盖旧证据。
并发任务先核工作树与在途专项；共享文件协调主责，只提交授权范围。此台账不新增审批、状态机、定时报送或发布门。

<a id="reading-budgets"></a>
## 7. 文档体量预算

机器预算只从下列标记块读取。超限优先删重复、缩小范围与按语义分段；不靠超长单行或提高阈值达标。

<!-- doc-read-budgets:start -->
{
  "byteBudgets": {"AGENTS.md": 12288, "agentsDoc/testing-guide.md": 20480, ".workbuddy/memory/MEMORY.md": 4096},
  "lineBudgets": {
    "CLAUDE.md": 20, "README.md": 120, "launcher/README.md": 430,
    "agentsDoc/agent-harness.md": 90, "agentsDoc/human-care.md": 90,
    "agentsDoc/documentation-governance.md": 150, "agentsDoc/self-optimization.md": 135
  },
  "readability": {
    "maxLineChars": 320, "maxParagraphBytes": 2048,
    "appliesTo": [
      "AGENTS.md", "agentsDoc/testing-guide.md", "agentsDoc/architecture.md",
      "agentsDoc/as2-web-panel-migration.md", "agentsDoc/workbench-ui-system.md",
      "agentsDoc/documentation-governance.md"
    ]
  }
}
<!-- doc-read-budgets:end -->

字节、可读性与 Launcher 单行 320 字符为硬门；七份行数预算仅提示，不因新增锚点/章节阻断提交。
`appliesTo` 内沿用每行 320 字符、连续非空块 2 KiB 的原检查；深文档普通长段按语义折到 160 字符以内，不损坏表格与代码。
canonical 只承载项目特定约束。深文档不另设总量硬限，保留角色和基线；超限随相关修改下沉或拆分，不堆回入口。

## 8. 巡检脚本

局部文档迭代运行 `node tools/validate-doc-governance.js --doc-only`，保留文档内容、预算、链接/锚点、活跃记忆与必读循环检查。
命中 Launcher 真源/README 或治理改动最终交付时运行 `node tools/validate-doc-governance.js`，执行原全量对账及装备函数三方一致性。
修改检查器再跑 `node tools/test-doc-governance.js`；Windows 终端先 `chcp.com 65001`。`--doc-only` 明示跳过项，不作为全量通过证据。

巡检核对入口与角色形状、基线标记、配置/偏好/CLI/Bootstrap/测试/Panel exact-set、runtime 身份、早退常量与世界观稳定节名。
本地链接支持同文件/中文/重复标题/显式锚点、引用式和 URL 解码；围栏内示例豁免，相对路径不能逃出仓根。
治理闭包内和新增/改动行的坏链接报错，其他旧债逐项警告；入口与活跃 MEMORY 的必读边查循环，背景互链不计入。
稀疏检出只对索引标记 skip-worktree 的缺失路径查 HEAD 树；普通缺失和已暂存删除不以历史对象兜底，也不下载省略二进制。
基线 `rev-parse --verify` 不单独证明任意完整 SHA 的对象或祖先可达性，需精确身份时另核历史。巡检器执行规则，不拥有业务真值。
