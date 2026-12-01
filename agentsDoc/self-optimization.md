# 自优化工作流

**文档角色**：会话归档 / 自优化 canonical doc。  
**最后核对代码基线**：commit `cfb1952e88553d8e5138d7c3e9b883a9beb035d2`（2026-11-03；仅核对知识归属与平台记忆边界）。

## 1. 授权前提与评估时机

只有原任务已包含相应仓库文档写入，或用户明确要求归档 / 写平台记忆时，才可实际持久化。以下信号只触发 Agent 在最终答复中评估“是否有值得保留的知识”，不产生写权限：

- 用户明确结束会话前；
- 完成较大开发任务后；
- 发现重要技术洞察、架构理解或踩坑经验时；
- 修改了 `AGENTS.md`、`README.md`、`agentsDoc/*`、`launcher/README.md`、`automation/README.md`、`scripts/FlashCS6自动化编译.md`；
- 用户主动要求巡检文档健康度时。

## 2. 归档判断

### 归档

在 §1 的写入已获授权前提下，内容满足任一即可：

- 跨会话有价值
- 纠正性知识
- 可复用模式
- 用户要求记录
- 文档治理或技术栈认知发生了稳定变化

### 不归档

- 一次性调试过程
- 已在代码注释中记录
- 未验证的猜测
- 外部模型 / Agent 的原始审阅、prompt 与中间讨论稿；只把经代码复核的结论并入既有 canonical doc 或 ADR
- 仅因会话时长、上下文压缩或 human-care 提示产生的状态；这些信号本身不授权归档

## 3. 归档目标

| 发现类型 | 归档到 |
|----------|--------|
| AS2 语法 / API 幻觉 | `as2-anti-hallucination.md` |
| AS2 性能发现 | `as2-performance.md` |
| 系统拓扑与链路理解 | `architecture.md` |
| 编码规范 | `coding-standards.md` |
| 测试选择（本次该跑哪些门） | `testing-guide.md` 选择矩阵 |
| 具体测试方法、runner 与恢复 | `testing-details.md` |
| 旧测试计数与历史证据 | 既有 ADR 与一次性归档 `docs/testing-guide-history-2026-09-17.md` |
| 游戏系统 | `game-systems.md` |
| 游戏设计决策 | `game-design.md` |
| 数据结构与 XML 约束 | `data-schemas.md` |
| 文档职责 / 维护触发器 / 基线规则 | `documentation-governance.md` |
| 技术栈保留 / 收敛 / 停止扩散决策 | `docs/tech-stack-rationalization.md` |
| 跨 Agent 运营知识 | `shared-notes.md` |

## 4. 文档治理收尾检查

如果本次会话修改了文档，收尾时额外检查：

1. 是否改到了正确的 canonical doc，而不是只改了入口摘要
2. 对应子系统真源实质变化且已复核时，是否更新了该文档 / 章节的 commit 基线；无关文档不跟随刷新
3. 是否清理了已知过时叙述，而不是把新叙述和旧叙述并存
4. 是否补上了新的维护触发器、测试入口或路径变更
5. 仅本次触及 `launcher/` 相关真源或 `launcher/README.md` 时，核对 runtime consensus/manifest、配置、用户偏好、CLI、测试分区、Bootstrap cmd 与 Panel registry exact-set
6. 局部文档迭代用 `--doc-only`；治理改动最终交付或第 5 项触发时，运行无参全量：

```powershell
chcp.com 65001 | Out-Null
node tools/validate-doc-governance.js
```

## 5. 知识持久化：双轨机制

### 轨道 A：仓库共享

`agentsDoc/shared-notes.md`

适合：

- 用户偏好
- 已知坑与 workaround
- 高频操作备忘

不适合：

- 详细技术文档
- 已在 canonical doc 中稳定记录的规则
- 会话临时状态

受 Git 跟踪的 `.workbuddy/memory/MEMORY.md` 不属于私有轨道：仅保留受限导航；日期日志与 topics 按[记忆治理](documentation-governance.md#agent-memory)作为历史证据。

### 轨道 B：平台私有记忆

- Claude Code：`~/.claude/projects/[项目]/memory/MEMORY.md`
- 其他平台：各自私有记忆机制

决策规则：

- 跨会话且对其他 Agent 可复用的稳定知识 → 轨道 A；已有 canonical 正文只留指针。
- 私有长期记忆只存跨会话复用的稳定环境/工具线索，附核验日期与失效条件；使用前复核。
- 会话临时进度、未完待办与一次性状态 → 留在宿主会话/任务上下文，不进入任何长期记忆。

## 6. 维护准则

- **渐进式**：每次会话填充一点，不追求一次完善
- **准确性优先**：共享规则只记录已核实信息及适用范围；未复核的独有实验保留来源、输入身份和不确定性，作为历史线索，不晋升规范
- **去重**：添加前检查是否已有相同内容
- **角色一致**：入口文档不堆深度实现，深文档不反过来充当路由页
- **权限不扩张**：归档、commit、push 与写平台记忆只能来自原任务范围或用户明确授权；human-care 不产生写权限

## 7. 文档健康度巡检

定期或用户要求时检查：

- 是否有过时或不准确的信息
- 是否有新系统、新子栈、新验证入口需要补充索引
- `AGENTS.md` 的任务路由是否覆盖当前工作场景
- 技术栈描述是否仍符合 `docs/tech-stack-rationalization.md`
- 入口文档是否突破 [documentation-governance.md 的阅读预算](documentation-governance.md#reading-budgets)

## 8. 长任务交接

用户表示要离开、睡觉或停止同步跟进时，按 [human-care.md](human-care.md) 处理：

1. 冻结可选 scope，不再主动开启新方向；
2. 任务已具体授权的施工、构建、等待、验证及外部 mutation 继续无人值守；
3. 只有真正的新权限、不可逆动作或不可替代的人类判断才暂停相应分支；
4. 在自然边界给一份合并状态：已完成、仍在运行、真实 blocker、醒来后唯一需要的动作；
5. 仅在原任务已授权时 commit、归档或写 memory，不为“收尾整洁”扩大写入范围。

交接是降低恢复成本的手段，不是新的验收门。不得强迫用户先读完状态、复制文本或确认“已休息”才能继续。
