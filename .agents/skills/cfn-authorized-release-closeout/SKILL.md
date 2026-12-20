---
name: cfn-authorized-release-closeout
description: 收尾已获授权的 CrazyFlashNight 任务，逐卡核对完成证据、提交与远端状态、GitHub Project 完成/归档，并回收本任务已合流临时工作树和沙盒。只读调查不触发外部写入；不处理全盘清理或代替 Runtime 发布协议。
---

# 授权任务收口

从仓库根执行。完成条件及关闭原因以 [看板合同](../../../agentsDoc/issue-board.md) 为准，知识归属见 [经验沉淀](../../../agentsDoc/self-optimization.md)。收口不扩张原任务授权。

## 1. 对账本卡与本轮证据

1. 先列本轮命中的提交/推送、发布、工单、Project 与回收分支。有相关工单时读取原 issue 和父卡；涉及 Project 操作时取得当前 item/field/option ID，不为纯源码任务补造看板动作。
2. 将源码、候选构建、候选执行、E2E、正式部署、标准入口与人类专项分别核对。保留 `false`、pending、失败和未测边界，不能以启动成功或总体好评关闭整批。
3. 按各卡原完成条件裁决：满足者 completed；取消/重复/被替代者 not planned 并说明原因；仍缺验收者保留开放。常驻 Epic 不随子卡完成关闭。
4. 运行 `git diff --check`，只提交已授权文件，记录本任务命中的检查结果。本批产生新合同或可复用结论才回写唯一 canonical；纯文字修订不额外追加规范。
   实际文档或治理变化按 [治理巡检](../../../agentsDoc/documentation-governance.md#8-巡检脚本) 选择 `node tools/validate-doc-governance.js --doc-only` 或全量对账，不扩大本卡验证范围。source-ahead 可合法收口，是否要正式发布取决于本卡条件和授权。

## 2. 完成远端与看板闭环

按当前授权选择提交/推送、关单和 Project 分支。只有提交/推送授权时，读回后结束该分支。

1. 获授权才提交、推送或发表评论；推送后读回远端 hash，核对本次提交包含关系、相关工作流及工作树差异。第三方原有脏文件保留，不为追求全仓 clean 做恢复或 reset。
2. 本卡要求正式部署时，先核对本轮目标身份、部署提交、Audit 与业务证据；已经闭合则复用这些可核回执，不重入发布。尚缺正式部署且已获授权才进入 [Runtime 发布技能](../cf7-formal-runtime-release/SKILL.md)。
3. 获授权关单时，逐卡写有边界的回执，再关闭 issue。Markdown 多行正文使用 `--body-file`，查询失败或写入 EOF 后先读回状态/评论，避免重复写入。
4. 获授权操作 Project 时，先设置最终 Status，再按授权归档。使用 machine ID 时，`gh project item-edit` 配 `--id`、`--project-id`、`--field-id`、`--single-select-option-id`，不得把 `--id` 与 `--field` 混用；跨机器或升级 `gh` 后先通过 `--help` 与只读查询核对参数及 ID，不做试写探测。
5. 对实际执行的分支读回 issue 的 state/state reason 或准确 item 的 Status/`isArchived`。普通 `item-list` 中消失不能证明已归档；GraphQL 字段是 `ProjectV2Item.isArchived`，不是 `archived`。

<a id="task-worktree-cleanup"></a>
## 3. 用完即清本任务工作树与沙盒

本节可独立用于任意普通开发、实验、失败、中断或仅交付候选的任务，不依赖正式发布或关单流程；先核对[工作树创建理由与消费者](../../../docs/contribution-workflow.md#worktree-policy)。只处理原任务允许回收的自建资源，不由本节触发提交、推送、发布或看板变更。

1. 在创建时记下任务独占工作树、短路径 checkout/cache、构建沙盒与证据出口（含脚本代建的 `attempt-N`）；收口或放弃时重读清单、活动任务及进程归属。历史任务目录、主检出、他人树与共享缓存不属于本次默认回收范围。
2. 对每棵待回收树检查以下只读结果，确认提交已进入实际接收分支（或本轮实验已明确废弃/导出补丁），并区分**唯一证据/存档/rollback** 与 **可再生缓存**（`tmp/`、`logs/`、普通构建产物、`node_modules` 等）。普通 status 干净不代表存档、原画、rollback 或 proofs 已保存；反过来，已合入或明确废弃的树不应仅因残留普通构建/测试缓存而永久滞留。

```sh
git worktree list --porcelain
git -C <task-worktree> status --porcelain=v1 --untracked-files=all
git -C <task-worktree> ls-files --others --ignored --exclude-standard
git merge-base --is-ancestor <task-head> <integration-ref>
```

3. 将需留的原始差异、测试档、验收记录、唯一源稿和发布证明归档到待删除树之外，并回读大小/逐件 hash；保留所需 rollback。仅分支存在、issue 已关闭或目录很旧均不证明可删；祖先核验不通过时先查 squash/cherry-pick/未合流内容。
4. 对照 `automation/dev.ps1`（活动复用索引 `tmp/runtime-dev/active.v1.json`）、`automation/start.ps1` 及发布队列，确认无进程、CS6 文档/锁、活动候选、lease、rollback 或试玩入口仍依赖该树，不凭文件年龄或单一索引条目直接删目录；同时检查 reparse point/junction，避免递归越过链接处理别的目录。无法证明归属或留存的项目保持原样并列为未回收。
5. 对已核验且原任务允许回收的自建临时树，用 `git worktree remove <task-worktree>` 正常注销；不要用 `--force`、全盘 `git clean` 或删除锁硬闯。失败后读回注册表及残余内容再处理，不盲删父目录。
6. 再查 `git worktree list --porcelain`、任务树是否消失、主检出原有差异与归档 hash。独立 clone/cache/沙盒只回收清单中已失去消费者的精确路径；分支、共享对象库、全机缓存及 `gc --prune=now` 不列入常规收口。

交付提交/远端/issue/Project 状态及清理或保留的资源。记录实际回收结果；目录逻辑大小不等于磁盘净释放量。
