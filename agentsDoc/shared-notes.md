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

## 4. 新建独立 XFL 资产库与大预览证据分流

- 程序化生成 Flash CS6 XFL 时必须同时满足：所有 `itemID` 第二段落在有符号 31 位正整数范围内（`<= 0x7fffffff`）、`DOMTimeline.name` 仅写末级元件名（不含目录前缀）、`<color><Color alphaMultiplier="..."/></color>` 放在 `</transformationPoint>` 之后、含 SVG 椭圆弧 `A/a` 或 `evenodd` 镂空的稿件优先用带二次贝塞尔展开的转换器（勿直接套仅支持基础指令的旧脚本）。
- 独立 XFL 经 `compile_test.ps1 -PublishOnly` 发布 `.swf` 后，顺手检查同目录是否生成 CS6 默认附带的同名 `.html` 包装页，提交前清理以免混入仓库。
- 多 MB 级评测 MP4、4K 校验海报与自包含离线 HTML 播放器不直接入主仓；统一发布到 `FlashNightModReborn/cf7-evidence` Release 并附 `SHA256SUMS.txt`，主仓 `Codex素材源稿/` 仅保留纯矢量 SVG 真源、精简事件 JSON 与 `provenance.json`，在 `docs/` 契约文档中写清证据仓直链指针。
