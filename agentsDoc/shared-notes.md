# 跨 Agent 共享记忆

只存跨会话复用的项目线索；技术规则归对应 canonical doc，临时进度与待办留在会话。

## 1. 工具能力使用前探测

模型、backend 和并发支持会变化。调用前探测当前宿主能力，不沿用旧批次的模型名、并发档位或兼容性结论。
头像生产按 [运行手册](../docs/怪物头像生产管线-可复用运行手册-2026-08-09.md) 进入；历史批次计数、digest 与模型实验仅作溯源，不作当前运行资格。

## 2. Git 中文文件名

每个 clone 可执行 `git config --local core.quotePath false`，使 Git 直接显示中文文件名。
终端编码与 `.as` BOM 规则见 [AGENTS.md](../AGENTS.md)。

## 3. 旧 Flash HTML 兼容出口

仍消费 Flash HTML（如 `<FONT>`）的出口，拼接显示文本时转义 `<`、`>`、`&` 为 `&lt;`、`&gt;`、`&amp;`，避免被当作标签吞掉。
此提醒仅适用于旧兼容出口；现役结构化 Tooltip 内容引擎与数据归属见 [Tooltip 引擎](../launcher/tooltip-engine/README.md)。

<a id="4-新建独立-xfl-资产库与大预览证据分流"></a>
## 4. 美术装配与大预览证据

XFL 结构约束与证据归属统一见 [美术装配](art-asset-assembly.md#5-独立素材库与确定性装配)。
跨工具操作按需使用 [资产流水线](../.agents/skills/cf7-asset-pipeline/SKILL.md)，不在共享记忆重复维护格式参数。

## 5. 跨机器检出与接班

相同仓库可有不同检出目录名；使用前核对仓库身份、HEAD、工作树与当前任务范围，公共命令从仓根执行。
机器安装位置、代理、会话存储格式和旧运行身份均为本地线索，不从一台机器复制为全仓前置。
原始会话与交付声明的复核见 [接班审阅](../.agents/skills/cf7-readonly-handoff/SKILL.md)。
