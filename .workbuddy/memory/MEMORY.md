# 项目记忆导航

**文档角色**：受限导航与术语提示；工程权威和操作权限见 [AGENTS.md](../../AGENTS.md)。
**核对基线**：`258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01，活跃导航与历史索引边界）。

<a id="联网操作顺序2026-12-02-用户明确约定"></a>
<a id="点阵成图-svg-xfl-元件2026-12-14-定型脚本在-tmpifrit-probe"></a>
## 按任务定位

| 任务 | 当前依据 |
| --- | --- |
| AS2 语义、编码、加载与编译 | [反幻觉约束](../../agentsDoc/as2-anti-hallucination.md)、[加载时序](../../agentsDoc/as2-load-timing.md)、[编译技能](../../.agents/skills/as2-flash-compile/SKILL.md) |
| 数据、数值、涂装与换皮武器批次 | [数据归属](../../agentsDoc/data-schemas.md#data-entry)、[武器批次技能](../../.agents/skills/cf7-weapon-variant-balance/SKILL.md) |
| 美术、XFL、图标与离线烘焙 | [美术装配](../../agentsDoc/art-asset-assembly.md)、[资产流水线技能](../../.agents/skills/cf7-asset-pipeline/SKILL.md) |
| Host / Web 与本地开发入口 | [源码地图](../../launcher/README.md#source-map)、[自动化说明](../../automation/README.md) |
| 正式 runtime 与授权收口 | [正式发布技能](../../.agents/skills/cf7-formal-runtime-release/SKILL.md)、[关单收口技能](../../.agents/skills/cfn-authorized-release-closeout/SKILL.md) |
| 跨端会话接班与只读审阅 | [接班审阅技能](../../.agents/skills/cf7-readonly-handoff/SKILL.md) |
| 研究证据、协作与知识归属 | [研究归属](../../agentsDoc/documentation-governance.md#optional-research-artifacts)、[协作](../../agentsDoc/agent-harness.md)、[记忆治理](../../agentsDoc/documentation-governance.md#agent-memory) |

本入口只提供定位。当前源码、对应合同与当前任务授权共同决定操作范围；历史要求和旧回执不产生新权限。
单机工具安装、网络配置与会话数据库定位留在平台私有记忆，使用前核对当前环境。

## 术语提示

本项目 Git 操作语境中的“暂存”指 Git 暂存区，不指 stash。
这条提示只消除词义歧义，不授予暂存、提交或其他 Git 操作权限。

## 敌人元件命名（2026-12-15 用户确认）

- **先有 XML 数值（`data/enemy_properties/` 的 key 即命名源头）→ 再做元件（linkage/文件名 = 该 key）→ 最后登记 `units.json`**。
  不要按 displayname 自造元件名，也不要为迁就元件名去改 XML。
- 元件名不带阵营前缀，除非有重名或本来就叫：`敌人-火精灵`、`敌人-伊芙利特`（用户定「芙」）、`敌人-炎骷髅`…；
  保留 `敌人-阿蒙眷属单刀/双刀`、`敌人-阿蒙-本体`、`敌人-阿蒙地形灼烧`（已实装 linkage）。

## 历史调查索引

日期日志与 topics 仅作历史线索，不作为活跃依赖；Git 是否仍跟踪由当前索引核验。
技术流程归对应 canonical 或按需 Skill；单次样本参数留在有输入身份的案例或本机记录。


- [整理前完整原文](../../docs/裁决存档/workbuddy-memory-cfb1952e-2026-11-03.txt)
- [可信度审计与裁决](../../docs/agent-memory-trust-audit-2026-11-03.md)
