# NPC 商店交易回归

在仓库根运行。日常检查无需存档。交易逻辑、清单交互或写入恢复发生变化时，再在 Windows 上复验实际扣物、入账与重启读回。

## 离线和浏览器

```powershell
node tools/cf7-agent/npcshop --check
node tools/test-npcshop-secondary-pages.js
node tools/test-npcshop-runtime.js
node tools/run-npcshop-harness.js
```

第一条只跑 Node 测试，已纳入 `npm --prefix tools/cf7-agent test` 和 `tools/run-identity-triple-gate.ps1` 的 NPC 段。它覆盖请求配对、金额与库存反例、乱序、重复提交、未确认结果、启动失败与材料商店依赖。最后一条用真实浏览器和模拟 Host 验证完整鼠标序列及交互。离线命令都不启动游戏。

## 隔离实机

准备可进入前治安官商店的普通主线 `cf7_agent_*` 测试档，背包至少空 16 格，且没有抗生素、普通 hp 药剂、普通 mp 药剂、砍刀、破旧的军刀、十文字大剑（显示为十文字光剑）和 MP7。使用已有可运行的 Core 和 `launcher/perf` 的 Playwright。若缺浏览器依赖，先执行 `npm --prefix launcher/perf ci --ignore-scripts`。不要与游戏、TestLoader 或另一轮实机任务并行使用同一个环境。

```powershell
chcp.com 65001 | Out-Null
. ./launcher/resolve-dotnet.ps1
$env:DOTNET_ROOT = Split-Path -Parent (Resolve-Cf7Dotnet -ProjectRoot (Get-Location).Path)
$env:DOTNET_ROOT_X64 = $env:DOTNET_ROOT
$seed = 'cf7_agent_example'   # 换成本机已有的隔离模板名，不带 .json
node tools/cf7-agent/npcshop --live --seed $seed --formal
```

上例运行现有正式 Core。要验开发候选，改用下列命令。传入的 ID 必须和 Agent Harness 解析到的候选一致，选错即停。两个入口均不构建或发布。

```powershell
$active = Get-Content -Raw tmp/runtime-dev/active.v1.json | ConvertFrom-Json
$id = Split-Path -Leaf $active.candidateRelativePath
node tools/cf7-agent/npcshop --live --seed $seed "--candidate=$id"
```

默认预期购买倍率为 1000。折扣模板可在末尾追加 `--expected-buy-rate-permille 850` 等整数（0 到 1000），首次、重开、成交及重启后均核对倍率。模板必须能触发余额不足和背包不足两种不同的拒绝；免单、持有封顶、目录缺货或锁定等不适用场景会停止，不能计为覆盖。

工具用独立短槽名克隆模板 JSON，在克隆中加入四组装备（每组 2 件普通、1 件强化，MP7 另加 1 件普通供单卖）与三叠药剂。按本轮快照定位格号、物品、目录和容量，保留模板原有物品。通过 Agent Harness 进入游戏并由 AS2 开店，Playwright 驱动实际 WebView2，观察请求与回包，不向交易接口注入成功结果。先核对 Core、进程和所加载的商店脚本，再按以下顺序验证。

1. 备份偏好后清除本轮布局选择，从默认紧凑布局进入。用底栏批售砍刀，强化件不提供入口。选第二把普通 MP7 核价，切到同名全售再切回原格，重新核价后只卖原格。将剩余普通 MP7 和十文字光剑按两组合售。核价前看组数，核价后按实际扣物核账。
2. 切到完整布局，整叠抗生素调为 1 件后重核，双击确认只消费新令牌。用悬停快捷入口批售破旧的军刀，往返切换后加普通药剂仍要确认。保护开启时，在空清单、同名全售和待确认报价下分别验证右键和双击不改清单。按整笔权威小计核账，不用单件取整结果乘数量。
3. 关闭出售保护，重开检查偏好，右键和双击各卖 1 件，两格药剂一次成交。
4. 购买确认显示军用帆布和数量，取消不发交易请求。再买入 2 件并做一次混合买卖。
5. 本地余额不足、AS2 容量拒绝都不成交。清单清空后快捷购买成功，再重开检查两个开关。
6. 14 次核价、11 笔成交。逐次核对来源、数量、令牌、净额、背包、战备箱和收藏。重启后检查四件强化装备仍在原格。保存退出时核对 JSON 提交回执和退出后读回的余额，以同一槽重启。面板重开只换面板身份，新进程另验库存会话和槽位凭据更新。

## 结果和异常

证据目录为 `tmp/npcshop/<本轮槽名>/`，查看 `result.json` 和截图。成功要求 `passed=true`、`readback=true`、`cloneRetained=false`。本机证据可能包含路径及画面，不要整目录提交。自动输入不能替代需要本人判断的感官验收。

模板选择、重启读回与清理遵循[隔离槽规则](../README.md#agent-harness-mcp)。进入游戏后，顶层种子保留导入前的内容，余额和物品以新角色目录的确认版本为准。正常收尾会还原商店偏好、检查模板及受保护存档，核对本轮克隆的原件、提交回执和历史链后清理。遇到 SOL 或未知文件会保留现场。失败时保留克隆和已写出的证据。先检查本轮进程、最后成功步骤和权威状态。写入或保存结果不明时不得再次提交或覆盖存档。若异常中断留下 `prefs.json`，核对本轮 WebView2 配置和当前偏好后再恢复，避免覆盖后续人工修改。

旧 A3 的完整取证入口已退役。共享协议位于 `tools/workbench-live-e2e/shop-shared/`，材料商店 A5 的独立资格、输入、录像和恢复规则继续按其原合同执行。
