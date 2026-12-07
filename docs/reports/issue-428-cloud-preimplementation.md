# #428 云端前置施工裁决（R0–R5）

**工单：CFN-428-PRO-CLOUD-PREIMPLEMENTATION。云端候选施工完成；CONDITIONAL GO / READY FOR LOCAL NATIVE ACCEPTANCE。R6 原生验收为 NOT_RUN。**

冻结远端 main：`c996b530fba6a0ee99a791de185f9fa14d0db6b1`。候选分支：`codex/cfn-428-cloud-preimplementation`。
工单来源：[维护者授权与 R0–R6 定义](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/428#issuecomment-7487047796)。
候选完整提交 SHA 及交付时远端复核结果回填 #428；本报告、证据及代码由同一候选提交绑定。

本轮实际修改生产 Host/Web 源码、共享消费者回归、常驻门和本地验收工具，没有修改 AS2、物品/配方/平衡台账、SWF、协议版本、持久化结构或正式 runtime。
原始现场回包和现场运行包身份仍未取得。以下生产 C# 执行证据与 TS 等价模型证据均不冒充真实 Host/WebView2/AVM1 交易或持久化。

## 裁决摘要

- 根因在冻结 HEAD 仍成立：Inventory/Shop 的整数摘要校验经共享调用链拒绝合法小数；KShop Web 及两个 E2E 证据消费者也存在整数假设。
- 新增窄 `BalanceSummaryProjection`，统一有限数值范围到 ±1,000,000，验证后深克隆原 Token。没有修改 `JToken.DeepEquals` 或全局 `TryReadInteger`。
- 当前 227 个可展示生产摘要与 20 条小数台账合同样本贯通真实消费者；14 条 unresolved 只贡献明确标记的数值合同夹具，未改变业务状态。
- 同批关键 Host 回归的两组定向反证：旧生产源码 34 项，**8 通过 / 26 失败**；错误 double 写回变异另加 DeepEquals 独立断言，共 35 项，**22 通过 / 13 失败**；最终候选完整共享测试 **1,012 通过 / 0 失败 / 0 跳过**。
- 常驻命令六阶段全部通过，当前执行约 20 秒。另保留两项已在冻结源码复现的既有失败：怪物 flags 排序测试、合成配方全局 identity 校验。它们没有被删除、豁免或以配表改值消除。
- 原生验收压缩为一个自动合成核心批次与明确保留的共享写操作批次。前者一次启动完成代表预览和一次投产，再重启读回；后者保留佣兵、伙伴、奖励暂存各自真实权威边界。
- 必留的真实 native 未知写注入目前 **BLOCKED / NOT_RUN**：现役 Harness 没有已核定的“丢弃指定一次 Host/AVM1 写响应”入口。已有生产 Host/Web 受控反证不能代签该项；本地闭合之前禁止完整 e2e_verified。

## R0：冻结、环境与红灯

领取时独立查询远端 main、读入 AGENTS 与命中专题，再创建上述候选分支。初始已检出的工作区干净，无用户未提交改动；三个并行子任务按文件所有权分工，随后由不同 Agent 审阅 Host 事务、常驻门和原生 runner。
交付前再次 `git ls-remote origin refs/heads/main`，冻结基线未发生漂移；若本地 R6 开始时 main 又变化，按末节命中闭包复核，不能沿用过期身份。

| 能力 | 实际环境与证据边界 |
|---|---|
| 系统 | Debian 13 x64；Node 24.22.3，npm 11.19.1 |
| C# | 按仓库 global.json 安装 .NET SDK 10.0.300 / runtime 10.0.8；官方 SDK tarball SHA-512 核对通过 |
| Host 执行 | 新便携测试链接实际生产 Task、validator、pending tracker、Newtonsoft.Json；不是 grep 或 C# 校验逻辑副本 |
| AS2 | 源锚定的既有 TS 模型及源码调用审阅；没有 AVM1 执行 |
| 浏览器 | Playwright 包可用，实际 Chromium 不可用；官方浏览器下载返回 403；浏览器渲染检查 NOT_RUN |
| 原生 | Windows Launcher 全套、WebView2、Flash、候选构建/启动/存盘均 NOT_RUN |

旧源码红灯从冻结提交逐文件导出生产闭包，沿用相同候选回归用例。源文件 SHA-256 清单和原始失败日志保存在证据目录。整数 -1/0/1/2 的两条路径共 8 项通过；小数、Float 1.0 及扩大后的合法边界被旧消费者拒绝。真实 Crafting preview 返回 `malformed_response`，与静态故障定位相符，但不证明原始现场实例已被重现。

## R1：生产者与消费者闭包

机器普查与准入资料见 [closure-inventory.json](../evidence/issue-428-cloud/closure-inventory.json)。选定 7,833 个第一方源码/脚本：候选工作树 5,912 个，冻结 HEAD 稀疏 blob 1,921 个；明确排除 vendor、构建产物和二进制，XFL/XML 内嵌代码不属于本次源码扩展名扫描。因两份 TS 文件含字面 NUL，最终使用 `rg -a / git grep -a`，选定范围内未扫文件为 0。得到 86 个 literal 命中文件、433 行，另列 18 个直接委托文件；稀疏补扫新增五个命中属于离线配表或 ItemCard 视觉样例，未发现另一运行时摘要 validator。独立防具 `armor-balance/record.ts` 的同名字段仍是其自身整数预算合同，不能随武器展示摘要放宽。
仅靠字段文字命中不能找到所有间接调用，下面另外列出实际共享调用链。

| 路径 / 关键入口 | 合同与拒绝后果 | 本轮处置及证据 |
|---|---|---|
| AS2 `InventoryPanelService.buildBalanceSummary / buildOutputPrototype` | 按实例 tier、confirmed、displayEligible、版本/digest 生成四字段；不合法时省略；商店固定基础 data | 保持生产者；既有 source-pinned model + parity + 实际 XML/台账生成 corpus |
| Host `InventoryTask.TrySanitizeItem` | 公共严格物品叶：缺省摘要合法，显式 null/坏摘要使严格物品失败 | 改调共享 helper；数值/形状/Token/缺省/伪造 marker 测试 |
| Host 库存 `TrySanitizeSnapshot → TrySanitizeInventoryResponseItem` | 仅既有授权展示入口隔离坏的可选摘要并产生 Host marker；坏核心 identity 仍失败 | 保留 #130 的公私边界；普通 snapshot、discarded 与 mutation snapshot 回归 |
| Host `ShopTask` 目录清洗 | 摘要错误仍拒绝对应严格目录响应；不得授予交易能力 | 与 Inventory 共用 helper；真实请求/响应路由测试 |
| Host `CraftingTask.IsAuthoritativePreview → IsAcceptedPlan → IsOutputPrototype` | 可提交时原型经严格物品清洗；commit 另检查 receipt 与 frozen prototype/plan 深比较 | 不改交易实现；真实 snapshot / blocked preview / ready preview / commit 与负例 |
| Host `CharacterBuildProtocol.IsBalanceSummary` | 严格四字段；此前已接受有限小数；既有 integral Float 的 formula/level 兼容保留 | 复用 weight 谓词，补 level 整数语义；原 Token 不归一化 |
| Host `NpcShopTask` 目录 safe-tree | 安全 JSON 树转发可选摘要；展示语义由 presenter 判定，不是新增严格交易叶 | 不强制套 Inventory 清洗；测试真实目录转发保真，Web ItemCard 拒绝坏展示摘要 |
| Host `MercTask` 候选 / 写回库存 | 候选严格清洗；写回 `inventorySnapshot` 沿用库存专用摘要隔离；核心快照畸形可成为 `delivery_unknown` | 合法小数候选和真实 equip 响应；不能把“坏摘要被隔离”误写成全部佣兵写必未知 |
| Host `PetTask` 候选、默认/托管/返还武器 | 武器分支严格；写回库存快照保留既有容错；坏严格武器/核心回执不能确认写成功 | snapshot / equip / withdraw 与错误回执；未知写仍要求对账 |
| Host `ItemUseTask.RewardStash` | page 条目经严格物品清洗；take/query 不带物品，另核验操作身份、数量、目标及权威状态；page 不取得未知 take 的解锁权 | 真实 page/take/query 流程；匹配权威查询之前不重放写、不错误解锁 |
| EquipmentTuning / ItemUse 其他共享委托 | 继续复用严格物品或既有库存快照入口；不因叶修复改变调校/使用状态机 | 调用闭包列入机器证据；共享叶回归及 TooltipService.Host 实际编译，不额外宣称调校原生验收 |
| Web `InventoryRuntime / KShopProtocol / CraftingRuntime` | 库存/目录/合成沿原业务路由；合法摘要漂移仍不得替代 frozen receipt；KShop 未知 save 只读恢复 | 修 KShop weight；库存补 level 整数语义；真实模块测试接常驻门 |
| Web `WorkbenchPrimitives.ItemCard` 及库存/商城/NPC/队伍 presenter | 只读归一化与显示；坏摘要不显示；原有显示用 -0→0 不进入 Host 交易 Token 清洗 | 补 weight 上界及 level 整数语义；真实三个公开消费者批量测试 |
| Equipment / KShop E2E `validateInventoryItem` | 证据叶必须认可同一数值域；不能因摘要合法而绕过 identity/quantity/额外键 | 两个真实函数同步修复；equipment 显式 null 不再等同缺省 |
| AS2 LootContainer / RewardInbox | 现役生产路径主动剥离摘要；和 RewardStash 的物品投影不是同一路 | 不增接口、不重新塞回摘要；保留既有剥离 |

真实准入结论：六把枪都需通过对应槽位、等级及实例资格；“在背包”不等于每个面板都会投影。T800 长枪路径不接受手枪 Kel-Tec-P50；其余五把仍需伙伴等级/托管状态满足。佣兵按当前佣兵等级与槽位筛选。
全量摘要门给每个 summary 组装合法的消费者 envelope，验证共享叶兼容性，**没有声称 227 件物品能进入全部业务候选，也没有执行 227 次交易**。

14 份合成文件实际有 353 条记录；三条目标产物配方仍为 HSR10tac `craft.weapon.058`、MK48 `craft.weapon.023`、Kel-Tec-P50 `craft.iron-spear.013`。另有三条材料引用见机器证据，不能把“三个目标产物”写成“只有三条配方涉及六枪”。
13 个 KShop 目录共 233 条条目，没有这六把现役小数武器；使用隔离合同夹具覆盖潜伏路径，不改正式商品表。

## R2：合同与最小施工

严格摘要为四字段闭集：

```text
state        = "confirmed"
weightLayers = JSON Integer 或 Float；finite；-1,000,000 <= value <= 1,000,000
formula      = 1
level        = 非负整数，且 <= Int32.MaxValue
```

缺省合法；显式 null、额外键、缺字段、错误 state、数字字符串、布尔及对象均不获得摘要资格。
Inventory/Shop 对 formula/level 继续要求 Integer Token。Character Build 保留既有“数值为整数的 Float”兼容，仅排除真正小数 level；JS 不具备 Newtonsoft 的 Integer/Float Token 区别，保持整数数值语义。
范围来自既有 CharacterBuild 与 Inventory Web，不为一张配方发明新域；负数与 2.1/2.3 均合法，不设 0.5 步进。

Host helper 的 double 转换只用于有限性/范围判断，输出 `weightLayers/formula/level` 均克隆原 JToken；越界大整数的转换异常被作为不合法输入处理。
未把“数值相等”改成“凭证相同”：Integer 1 与 Float 1.0 跨回包互换仍会破坏事务证据。

最小化取舍：

- C# 两份重复摘要 sanitizer 合并为无状态窄 helper；Character Build 复用 weight 谓词而保留自身非 weight 兼容性。没有引入通用 schema 框架或新的运行时依赖。
- Web 保留既有三个模块的接口和职责，靠同一真实 corpus 门发现漂移；不为五行叶合同增加跨语言运行时协调层。
- NPC safe-tree、库存专用展示容错与严格交易凭证承担不同职责，统一的是合法数值域，不强行统一它们的拒绝/降级策略。
- 每次摘要验证仍为 O(1)，投影分配规模不变；没有增加 AS2 战斗热路径、全局状态或持久化字段。较多新增代码集中于测试和验收，不进入游戏运行包。

## R3：事务安全与反证

| 证据 | 实际执行与结论 |
|---|---|
| 数值等价类 | 17 个合法权重：旧整数、Float 1.0、0.5/1.5/3.5、-0.5/-0.25、2.1/2.3、±1e6、边界内小数、-0.0；12 类非法权重及摘要形状/非 weight 负例 |
| Token 保真 | Integer 1 / Float 1.0 / Float 1.5 经真实 sanitizer 与 Newtonsoft 序列化往返保真；克隆不共享可变 token |
| 错误修法反证 | 仅在临时生产源码副本把 weight 的 DeepClone 改为 `new JValue((double)input["weightLayers"])`，35 项中 13 失败；含整数及边界整数路径、DeepEquals 区分消失 |
| 合成生命周期 | 实际 Task 路由覆盖 snapshot、缺料不可提交、条件满足后才附 token/plan、preview→一次 commit、强化继承、bag/battlebox/mixed、returnedMods |
| 凭证篡改 | 合法 1.5→2.1 漂移、Integer↔Float 漂移、acceptedPlan/prototype/receipt 不一致仍为 malformed_response / requiresReconcile / needs_reconcile；二次写被拒 |
| 原有分支 | 复用整组既有 Crafting 测试，保留装备/堆叠产物、数量、送达、余额、材料、selector/token、超时、错误恢复目标、匹配 preview 恢复等检查；未删旧断言 |
| 共享写 | Inventory mutation、Merc equip inventorySnapshot、Pet 托管/返还、RewardStash take/query 走实际生产请求/响应处理；坏核心或严格物品回执不因合法 weight 获得确认权 |
| Web 恢复 | KShop 小数目录能够参与合法未知 save 对账；字符串/越界摘要不清锁；显式重试仅增加读请求；Crafting 合法摘要 drift 不代替 frozen 原型 |

便携工程不是另造 Host：七组已有 Task 测试与新摘要测试直接链接生产源码。WinForms 不能在 Linux 加载，因此每次编译从当前 `WebOverlayForm.cs` 提取 17 个纯 owner/envelope 方法与一个 enum；缺失、重复、不支持的声明使构建失败，生成物只在 obj/ 并附源哈希。
仅 socket/日志外部 I/O 使用窄替身，误走真实 socket 构造路径会抛异常。此证据不包含真实窗口调度、WebView2、网络 socket 或 AVM1。
原 Windows `Launcher.Tests` 也正常收录新增测试；另补 TooltipService.Host 的共享 helper 链接并实际构建通过。

## R4：全量常驻门与实际结果

输入为当前 XML、完整台账和既有 `buildWeaponSummaryParityReport`，不是人工维护的 227 件列表。
当前扫描 59 份物品 XML、613 个 profile（其中 weapon family 374、data 变体 44）；AS2 等价模型 / tool projection / balance-check 可展示项均为 227，投影差异、parse error、validation error、额外 evidence error 均为 0。
20 条小数台账中 6 条现役、14 条 unresolved；后者测试行保留 declaredStatus，并显式标注 contract-only。

完整门：

```sh
npm ci --prefix tools/cf7-balance-tool --ignore-scripts --no-audit
node tools/run-balance-summary-compatibility.js --dotnet <exact-SDK-dotnet> --output tmp/cfn428/compatibility
```

该命令按顺序执行 producer→三个真实 Web 消费者、两个证据叶、Crafting 协议、KShop 恢复、原生计划/存档差分纯测试、真实 Host 共享测试；缺依赖、超时、任一步失败均非零，不把未执行算通过。
默认 npm test 纳入动态 Web corpus；新增 GitHub Actions workflow 接完整门，覆盖数据/工具/相关 Host/Web/测试变更。未在云端冒称 GitHub Actions 服务器已执行；本机执行的是同一门命令，CI 稀疏输入闭包已按 parity 输入清单核对。

| 实际命令 / 检查 | 结果 |
|---|---|
| 完整兼容门 | 六阶段 PASS；1,012 Host，76 verifier，43 Crafting，11 KShop recovery，22 native-preparation；0 跳过 |
| 生产 corpus → Web | 227 + 20 行 × 3 消费者；54 个边界/形状案例、164 条断言 |
| 冻结 Web 重放 | KShop 接受 221/227、拒绝恰为六把现役小数枪；20 条小数合同样本全拒；Inventory/ItemCard 接受全部；候选均接受 |
| Inventory / KShop presenter / primitives | 93 / 50 / 14 项通过 |
| NPC runtime / secondary pages | 15 / 23 项通过 |
| panel contracts | validator 通过；73/73 测试通过 |
| panel runtime / character item-use / inventory stash & storage & quick | 对应现有 Node 脚本全部退出 0 |
| balance-tool typecheck | canonical 命令退出 0 |
| roundtrip / balance-sync --check / balance-check / weapon-summary-parity | 110/110；其余均退出 0 |
| balance-tool npm test | 959 通过，1 失败；冻结源码同一测试 22 通过 / 1 失败，确认既有 |
| validate-crafting-recipes | 退出 1；冻结源码与数据独立重放同样在进阶防具[90] 缺/坏 recipeId；目标三条身份完整 |
| TooltipService.Host build | 成功，0 error；12 条既有未赋值字段 warning |
| diff / document governance | diff --check 通过；文档治理通过，保留历史链接债 warning |
| Chromium UI / Windows Launcher full suite / AVM1 / native save | NOT_RUN，留 R6 |

既有失败不消音：`packages/xml-io/tests/monster-flags.test.ts:171` 取第一个 partial 记录，默认 en-US locale 下先得到“敌人-下线怪”，测试期待“敌人-残缺怪”。独立冻结源码、独立 npm ci 重现相同失败；不修改怪物源码或测试。
全局配方 validator 既有失败同样独立导出冻结数据重现，未运行 `--assign-missing`，未改数据规避。
Typecheck 所需的 field-usage 与空 batch-preview 临时报告由现役生成器产生；增量声明缓存重建后 tracked tsbuildinfo 已还原，没有把生成缓存纳入候选。

证据 verifier 的明确边界：旧 KShop `production-closure` 在模块导入时因 BUILD_FILES 与 runtime-inputs.v2 漂移报错。纯摘要测试加载完整真实 evidence-verifier 源码，仅将该未使用依赖替换成“任何访问即抛错”的 Proxy。
测试没有宣称完整 KShop live bootstrap、closure 或 receipt 链已验证，也没有修改/放宽旧 closure 门。本地 runner 另走现役完整 v2 冻结源码验证。

## R5：验收前移与本地最短工单

执行入口及逐步预期：[issue-428-native-acceptance.md](issue-428-native-acceptance.md)。
新增 `tools/workbench-live-e2e/balance-summary/` 下的 plan、run-native、audit-save 与测试；计划可在云端生成，真正执行必须显式 `--execute` 且在 Windows。

自动核心按真实配方/物品元数据生成隔离夹具：HSR10 只放战备箱，先证明缺料，再通过真实 UI 的既有战备箱 toggle 满足材料；铁匠开启、装备强化 7，用实际 preview 的权威成本核对一次 commit。MK48/P50/旧整数 UZI 保留实际可提交预览；前两者与主样本同一 commit 核心，17 数值类及装备/堆叠/返还等事务差异已在生产 Host 测试覆盖，省去重复 native commit，不省略独立工作台预览。

runner 在写 clone 前绑定 `FrozenSourceCommitOid=HEAD` 的完整 runtime v2 校验、确切 candidate 路径/identity、无并行 Core；沿用 CloneSaveGuard 的目标锁、种子 JSON/SOL、其他存档 hash 守恒。
仅通过当轮观察到的 DOM ref 触发操作；被动监听真实 panel_resp，不伪造回包。receipt 物理槽→严格库存投影→同一卡片/名称/weight 绑定角标；核对材料、货币、产物、强化、未参与装备原实例与位置，再重启核对 inventory/collection/余额。

异常没有自动重发 commit、自动解锁或覆盖恢复：保留 Core/clone/recovery 资料，由本地 Agent 读取实际状态并按权威对账。通过时才释放隔离 clone。
佣兵、伙伴、暂存各保留至少一次真实转移/取回与相应候选/托管读回；`audit-save` 对库存、佣兵托管、伙伴托管、v2 暂存的完整实例与数量做跨域守恒，并检查非目标存档不变。守恒本身不能证明操作发生，必须配真实 native 响应/快照。

原生准备的 22 个纯测试验证计划、存档差分、错误成本/材料/重复产物/无关装备破坏、未知 ownership schema 等反例；不是 22 次原生验收。
受控未知写探针、KShop 隔离目录、队伍/暂存剩余步骤以及失败恢复均在 R6 工单列明；此批不伪造实机截图和回执。

## 交付、合并风险与回滚

- 云端：R0–R5 候选与可执行证据齐备；允许进入本地验收。两项既有全仓失败明示，不能把本轮结果称“仓库所有测试全绿”。
- 本地：先核对候选与最新 main，再构建真实候选，执行未跑的完整 Windows suite 和 R6 最小原生批次。main 漂移只复核命中闭包；merge/rebase 后重新绑定源码、重跑常驻门与 runtime coherence。
- 易冲突位置：Inventory/Shop 摘要清洗、CharacterBuild 的叶合同、三个 Web 模块、平衡工具 exports/package scripts、两个 E2E verifier、测试工程与 CI。不得用冲突解决恢复整数限制、引入 double 写回或误删库存专用隔离。
- 生产变更无存档 migration、无数据回填。未合并前可弃用候选分支；若之后合并，按维护者流程 revert 本候选提交，重新构建/验收相应候选，不能只换 DLL 冒签闭包。
- 本轮没有推进 main、发布正式 runtime、修改真实玩家存档或关闭 #428。正式 promotion 与 issue 收尾须另行授权；compiled → candidate_built → candidate_executed → e2e_verified → promoted → standard_entry_verified 的证据等级保持区分。

## 证据索引与复跑

[evidence README](../evidence/issue-428-cloud/README.md) 列出原始命令、退出码、日志、基线/变异源文件哈希、候选源码哈希及动态 corpus 摘要。完整 corpus/大对象按命令即时生成，未提交另一份权威台账。
原始命令记录含本轮绝对工作目录和 exact SDK 路径，复跑时只替换环境路径，不能替换生产者/消费者实现。本地 R6 无需重新做根因研究，也不必把旧代码红灯再当作实机验收。
