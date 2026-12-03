# 项目记忆导航

**文档角色**：受限导航与术语提示；工程权威和操作权限见 [AGENTS.md](../../AGENTS.md)。
**核对基线**：`258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01，活跃导航与历史索引边界）。

## 按任务定位

| 任务 | 当前依据 |
| --- | --- |
| 编译目标、环境、异常恢复 | [验证选择矩阵](../../agentsDoc/testing-guide.md#as2)、[CS6 操作合同](../../scripts/FlashCS6自动化编译.md)、[CS6 4G 地址墙取证](../../docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md) |
| AS2 语义、BOM、跨 SWF 生命周期 | [反幻觉约束](../../agentsDoc/as2-anti-hallucination.md)、[加载时序](../../agentsDoc/as2-load-timing.md) |
| 数据、数值与派生物 | [数据归属](../../agentsDoc/data-schemas.md#data-entry)、[游戏设计](../../agentsDoc/game-design.md) |
| XFL、linkage、图标 | [美术装配](../../agentsDoc/art-asset-assembly.md)、[Linkage Scanner](../../tools/linkage_scanner/README.md) |
| Host / Web / 原生对话 | [源码地图](../../launcher/README.md#source-map)、[本地开发入口](../../automation/README.md) |
| 独立研究工具、大样本与迁移 | [研究工具与证据归属](../../agentsDoc/documentation-governance.md#optional-research-artifacts) |
| 协作、范围与经验归属 | [Agent harness](../../agentsDoc/agent-harness.md)、[记忆治理](../../agentsDoc/documentation-governance.md#agent-memory) |

本入口只提供定位信息。执行依据从当前源码、对应合同和当前任务授权取得；
日期日志、历史实测、旧机器路径和过去用户要求不能替代这些依据。

## 术语提示

本项目 Git 操作语境中的“暂存”指 Git 暂存区，不指 stash。
这条提示只消除词义歧义，不授予暂存、提交或其他 Git 操作权限。

## 联网操作顺序（2026-12-02 用户明确约定）

所有联网操作（git fetch/pull/push/ls-remote 等）按以下顺序执行：

1. **先恢复宿主存根**：`git checkout -- flashswf/gk-1-s.swf`（Steam 授权存根，运行时写入，不纳入提交）。
2. **清除沙箱代理变量，走 Watt Toolkit 本地反代**：命令前加前缀
   `env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u all_proxy -u ALL_PROXY`
   并加 `-c http.version=HTTP/1.1`。沙箱代理 `127.0.0.1:58238` 会绕过反代、导致 schannel 中断。
   反代识别：`Steam++.Accelerator` 监听 `0.0.0.0:443`，hosts 中 github.com 指向 127.0.0.1（前提：用户已开启 Watt Toolkit + DoH）。
3. **反代不通再走其他方法**（如直连、手动推送等），并在回复中说明。

此约定只规定网络通道选择顺序，不改变各操作的授权边界；工程权威仍见 AGENTS.md。

## 历史调查索引

日期日志与 topics 已退出 Git 索引；本机副本只作调查线索，不作为活跃导航依赖。
需要追溯时查 Git 历史或下列既有归档，当前操作仍从上方任务入口定位。

- [整理前完整原文](../../docs/裁决存档/workbuddy-memory-cfb1952e-2026-11-03.txt)（含原始 BOM，原字节保存）
- [本轮可信度审计与裁决](../../docs/agent-memory-trust-audit-2026-11-03.md)
