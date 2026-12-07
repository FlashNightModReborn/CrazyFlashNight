# #428 原生验收前移与 R6 最短领单说明

工单：`CFN-428-PRO-CLOUD-PREIMPLEMENTATION`。冻结主线：`c996b530fba6a0ee99a791de185f9fa14d0db6b1`。本报告覆盖 R5 工具、共享消费者实际准入与 R6 交接；候选提交、完整云端门禁及总体裁决以同批施工总报告和 #428 回填为准。

**裁决：READY FOR LOCAL NATIVE ACCEPTANCE。** 已实际施工可运行的计划生成器、Windows 候选 runner、存档守恒检查和两个现役 E2E 消费者修复。云端执行了确定性源码数据计划和纯测试；**Windows Host / WebView2 / AVM1 路线均为 `NOT_RUN`**。没有生成原生截图、交易回执或假成功文件。`plan_only`、纯测试通过、候选构建、候选执行、完整原生验收是不同证据等级。

## 1. 已交付的工具与范围

| 文件 | 实际功能 | 证据上限 |
|---|---|---|
| [native-plan.js](../../tools/workbench-live-e2e/balance-summary/native-plan.js) | 从现役 items manifest、全部 crafting manifest 和当前 producer corpus 定位真实配方、旧整数对照；生成只作用于隔离克隆的夹具；核对真实提交后的存档差分 | 确定性计划与离线检查 |
| [run-native.js](../../tools/workbench-live-e2e/balance-summary/run-native.js) | 复用 `HarnessOrchestrator`、`CloneSaveGuard`、runtime identity 和 full v2 source verifier；一次启动批量真实 UI 操作，一次持久化重启 | 执行后仅能给出核心路线结果；人工剩余项始终列出 |
| [audit-save.js](../../tools/workbench-live-e2e/balance-summary/audit-save.js) | 只读捕获目标 JSON / owned SOL、全部非目标存档；对库存、佣兵托管、伙伴托管和 v2 暂存中的完整装备实例、数量及货币作守恒核对 | 所有权守恒；不能单独证明某次操作发生或恢复已完成 |
| [verifier.test.js](../../tools/workbench-live-e2e/balance-summary/verifier.test.js) | 调用真实 equipment / KShop evidence item validator，覆盖数值域、坏形状、数量与展示标记，并遍历当前全量 corpus | 真正的生产验证函数；不是 native bootstrap |
| [native-plan.test.js](../../tools/workbench-live-e2e/balance-summary/native-plan.test.js) | 真源配方与夹具、单次合成数量/货币/完整实例/非参与槽位、重启读回、runtime 绑定与跨托管守恒负例 | 合成数据测试；不是原生回执 |

没有新增生产事务状态机，没有改 Host 写入权威、AS2 或 SWF，没有改变任何武器/配方/商品数据。`audit-save.js` 不写存档；`run-native.js --execute` 只通过已有 clone guard 写全新 `cf7_agent_*` 目标槽。

### 1.1 现役 E2E 合同修复

`equipment/protocol.js::validateInventoryItem` 和 `kshop/evidence-verifier.js::validateInventoryItem` 原先仍把摘要权重当整数。现接受真正 `number`、有限、闭区间 `[-1000000,1000000]` 的任意实数。保留严格四键、`state=confirmed`、`formula=1`、`level` 非负 int32、装备数量和所有身份/能力限制；equipment 对显式 `balanceSummary:null` 补为拒绝，KShop level 补齐 int32 上界。

初版 70 项定向测试在旧函数上为 **53 通过 / 17 失败**，失败包含合法正负小数、equipment 范围端点及显式 null。修复后初版 **70/70**。随后补充整数越界、与合法整数摘要组合的独立负例及 corpus 回放；最终本域 **98/98**：76 项 evidence consumer 测试和 22 项计划/存档/守恒测试。其中两项 corpus 测试分别循环全部 production 与 fractional-contract 行，数量随生产数据变化，不把 227 或 6 固化为永久门槛。

KShop 历史 `production-closure.js` 在导入时执行硬编码 BUILD_FILES 清单核对，与本基线 `runtime-inputs.v2` 的 producer 清单存在漂移，导致完整旧 verifier 导入在消费者执行前中断。这次**没有修改或绕过生产 closure gate**。定向单测加载整个真实 `evidence-verifier.js` 源码，只隔离未使用的 closure 依赖，任何访问立即抛错。此项测试通过不能写成“旧 KShop live bootstrap 通过”。新原生 runner 直接复用 `generic-opener` 中的纯 save-universe 函数，其导入闭包不经过 `production-closure`；实际 Linux require 与测试已执行。

## 2. 真正的故障位置与等价类

HSR10tac 缺料时的 `preview.output` 是旧合成 brief，没有 balanceSummary，也没有 acceptedPlan / craftToken。条件满足后才产生 `acceptedPlan.outputPrototype.item.balanceSummary`；这才触发原来的整数校验失败。runner 对 blocked preview 明确断言没有凭证，对 ready preview 核对原型摘要，并在 commit 核对 `outputReceipt.item` 与冻结计划。不能到 `preview.output.balanceSummary` 上寻找不存在的字段。

对应生产链见 [CraftingPanelService.as](../../scripts/类定义/org/flashNight/arki/item/CraftingPanelService.as) 的 `buildPlan` / `projectPreview` / `commit`，以及 [crafting-runtime.js](../../launcher/web/modules/crafting-runtime.js) 的 `validateBusinessResponse` / `validAcceptedPlan` / `validOutputReceipt`。

| 本地代表 | 必须真实证明 | 可省略的重复工作及依据 |
|---|---|---|
| HSR10tac，1.5 | 缺料、条件满足、原型合法、一次 commit、材料/余额/+7、背包角标、同候选重启 | 核心写闭包代表；绝不以纯数值单测代替 |
| MK48，3.5 | 实际 ready preview、原型四字段与来源对应 | 可省略额外 commit：与 HSR10tac 同 Armory UI、同 CraftingTask / AS2 commit / outputReceipt 核；所有权和类型反证由同核 Host 测试覆盖 |
| Kel-Tec-P50，0.5 | 铁枪会真实 ready preview，确认另一工作台适配器没有吞掉原型 | 可省略额外 commit：Ironspear 仍委托同一 CraftingRuntime / Host / AS2 写核；保留真实不同适配器预览，不用 MK48 代签 |
| 当前自动选择的旧整数 confirmed 对照 | 实际 ready preview 与整数摘要保留 | 原生不重复逐整数投产；Newtonsoft Integer/Float / DeepEquals 反证属于真实 Host 单测，同值 Float 归一化不能拿 JS 数值相等冒充 |
| 背包 | commit 回执物理槽、strict snapshot、同一可见 DOM 卡片的名称和角标全绑定 | 不能用页面任意 `1.5` badge 或另一装备代签 |
| 佣兵、T800、暂存 | 各一个真实读路径和必要转移/取回，含其私有恢复域 | 不能只因为它们都调用 Inventory sanitizer 而省掉领域私有写/恢复；无需每把枪重复转移 |
| K 商城 | 合法/非法小数目录隔离夹具 | 无现役小数商品时不改正式商品表、不购买无关商品；夹具结果不记真实商城原生购买 |

本批基线计划选中的旧整数是 **极品 UZI 战术版，weightLayers=3**。这是按真实可施工配方的材料数、成本与索引排序选出的结果，后续数据变化会自动重新选，不能硬编码该结果作为永久合同。

### 2.1 六把枪的真实准入

下表是本基线 `profileKey=data` 的真实 XML/corpus 值。强化 +7 与需求等级是不同量；不能把强化等级拿去通过佣兵/伙伴准入。

| 物品 | 权重 | 需求等级 | use / subtype | 佣兵槽位及最低等级 | T800 真实条件 |
|---|---:|---:|---|---|---|
| Kel-Tec-P50 | 0.5 | 35 | 手枪 / 冲锋枪 | 13 或 14，佣兵 ≥35 | 不在长枪候选中；不能伪造托管覆盖 |
| RPG28 | 0.5 | 44 | 长枪 / 发射器 | 12，佣兵 ≥44 | 全武装 rank2，宠物 ≥44 |
| RShG4 | 0.5 | 57 | 长枪 / 发射器 | 12，佣兵 ≥57 | rank2，宠物 ≥57 |
| HSR10 | 0.5 | 25 | 长枪 / 战斗步枪 | 12，佣兵 ≥25 | 武器扩展 rank1 且宠物 ≥25，或 rank2 |
| HSR10tac | 1.5 | 30 | 长枪 / 战斗步枪 | 12，佣兵 ≥30 | rank1 且宠物 ≥30，或 rank2 |
| MK48 | 3.5 | 20 | 长枪 / 机枪 | 12，佣兵 ≥20 | rank1 且宠物 ≥20，或 rank2 |

佣兵 [MercLoadoutService.as](../../scripts/类定义/org/flashNight/arki/merc/MercLoadoutService.as) 的 `evaluateItemForSlot` / `buildCandidates`：物品必须是装备实例、type 武器/防具、use 与槽匹配、有效需求等级向上取整后 ≤`merc[0]`。现役已登记佣兵、未出战、非战斗地图、无装备锁，才允许操作。`scope=slot` 按 use 预筛；`scope=backpack` 会投影全部占用背包格，**不合资格的装备也可能带摘要进入候选 envelope**。原候选投影失败不能因 `eligible=false` 就判成不可达。佣兵 loadout brief 会剥离摘要，候选 item 则保留完整库存投影。没有代码依据的性别或职业门不应添加。

伙伴 [ManagedLongGunService.as](../../scripts/类定义/org/flashNight/arki/merc/ManagedLongGunService.as)：只有 petId=66 的 T800 支持托管。rank0 上限 `min(15,宠物等级)`，只接受冲锋枪/突击步枪或 HKG3；上述五把长枪均不满足 rank0。rank1 上限 `min(30,宠物等级)`，rank2 为宠物等级；候选列表保留不合资格长枪并给 lockReason。托管原始快照中的 `mods/tier/shot/subweaponShot/lastUpdate` 不能被 AI 运行时克隆的消耗/补弹改写。取回是所有权位置移动，不应额外记 gain/loss。

奖励暂存 [RewardStashService.as](../../scripts/类定义/org/flashNight/arki/item/RewardStashService.as) 的 `page` / `projectPageEntry` / `moveIntoInventory`：只投影 `save.ext.rewardInbox` 的真实 v2 entries；把枪放进背包不等于覆盖暂存。每个装备条目需要合法完整 BaseItem、entryId/revision 和 store 身份。取回要走 `stashTake`，原完整装备移入背包；拒绝或容量不足时仍保留原条目。

## 3. 云端真实执行命令

仓库根目录执行；corpus 由现役离线工具的真实 parse/projection 生成。

```sh
cd tools/cf7-balance-tool
npm run weapon-summary-consumers -- --corpus-output ../../tmp/cfn428/consumer-corpus.json
cd ../..
CF7_BALANCE_SUMMARY_CORPUS=tmp/cfn428/consumer-corpus.json \
  node --test tools/workbench-live-e2e/balance-summary/*.test.js
node tools/workbench-live-e2e/balance-summary/run-native.js \
  --plan-only --corpus tmp/cfn428/consumer-corpus.json \
  --out tmp/cfn428/native-plan.json
node --check tools/workbench-live-e2e/balance-summary/run-native.js
```

本域最终测试 **98/98、退出码 0**；plan-only **退出码 0**，明确输出 `PLAN_ONLY_NATIVE_NOT_RUN`。解析源数据得到 HSR10tac 武器合成 index57 / `craft.weapon.058`、MK48 武器合成 index22 / `craft.weapon.023`、Kel-Tec-P50 铁枪会 index12 / `craft.iron-spear.013` 和旧整数武器合成 index29 / `craft.weapon.030`。这些索引是本次真实扫描结果，runner 每次从作者数据重新解析。

原始本域运行日志在云端工作目录 `428-verifier-red.log`、`428-verifier-green.log`、`428-native-plan-test.log`、`428-r5-green.log`；根 Agent 的最终证据索引应归档这些日志或其摘要/hash。暂存测试中的模拟 save、模拟 commit 只存在测试内存，绝不充当 native runDir 文件。

## 4. 可领取的 R6 工单：CFN-428-R6-NATIVE-MINIMAL

### 4.1 领取边界与前置条件

1. 检出本批候选完整 SHA；记录 `git rev-parse HEAD` 与执行时 `origin/main`，若主线已推进，复核差分后再构建。使用隔离 checkout/worktree，保护本机未提交成果。任何候选不直接推进 main。
2. 使用仓库指定 SDK/Windows 依赖与现役 `automation/dev.ps1` 构建隔离 runtime。默认不重编 SWF；若本地现役 asLoader 与源合同不符，记为阻断，不能假称本批云端验证了该二进制。
3. 选择**已有战备箱解锁（主线进度 >13）的安静营地 seed**，不处于战斗、书中关卡或自动产出流程。seed 只读，fixture 不推进剧情。现有 runtime 必须全部退出，APPDATA 可枚举 owned SOL。
4. 选全新 `cf7_agent_428_<唯一后缀>`。runner 拒绝已有目标 JSON 或 owned SOL，不接管残留锁。它把克隆的背包/战备箱替换为明确测试库存，材料补齐，金钱=1,000,000、K点=100,000、铁匠=1 且启用、样本装备=+7、人物等级至少满足四个预览；其他持有区和域保留。所有改变只发生在克隆。
5. HSR10 两件放在克隆战备箱，背包没有 HSR10；不启用直扣时真实缺料，点现役直扣 toggle 后满足。材料进入真正 `collection.材料`，不会把普通材料伪塞到背包。预览允许1件，输出预留 ≥5 个空格。

**为什么没有复用旧 `crafting/run-crafting.js` 全流程：** 它的固定证据规划只接受消耗材料全部在背包的路线，且固定观察 50 背包 / 40 战备箱；当前 HSR10tac 真实配方含材料集合。新 runner 复用现役 agent runtime、隔离保护和真实 Web/Host 验证函数，避免把旧固定夹具当真实配方，也不扩建另一套交易权威。

### 4.2 最短自动核心命令

以下为 PowerShell，在候选仓库根执行。路径/seed/目标槽必须是本机实际值；`active.v1.json` 由现役 dev 工具生成，不手工伪造。

```powershell
$cfnRoot = (Get-Location).Path
$cfnCommit = (git rev-parse HEAD).Trim()
npm ci --prefix tools/cf7-balance-tool --ignore-scripts
& .\launcher\tests\run_tests.ps1 -ResultsDirectory (Join-Path $cfnRoot "tmp/cfn428/windows-tests")
& .\automation\dev.ps1 -BuildOnly
$cfnPointer = Get-Content .\tmp\runtime-dev\active.v1.json -Raw | ConvertFrom-Json
$cfnCandidate = Join-Path $cfnRoot $cfnPointer.candidateRelativePath

# 常驻总门禁会生成当前 corpus；若尚未生成，可直接使用第 3 节的 producer 命令。
node tools/run-balance-summary-compatibility.js --output tmp/cfn428
node tools/workbench-live-e2e/balance-summary/run-native.js `
  --plan-only --corpus tmp/cfn428/consumer-corpus.json --out tmp/cfn428/native-plan.json
node tools/workbench-live-e2e/balance-summary/run-native.js `
  --execute --corpus tmp/cfn428/consumer-corpus.json `
  --candidate-root "$cfnCandidate" --seed-slot "<现有安静营地 seed>" `
  --slot "cf7_agent_428_<唯一后缀>"
```

如果总门禁把 corpus 写到另一个输出目录，以实际输出路径传入 `--corpus`。源文件有未提交变更会在写存档前阻断。runner 还在克隆前执行既有 `verify-runtime-bundle-v2.ps1 -FrozenSourceCommitOid HEAD` 的**完整**验证，要求 `frozen-source` / passed；没有 `IntegrityOnly`。每次启动前检查选择器仍指向显式 candidateRoot，并复核 build identity / payload closure / Core bytes；启动后检查真实进程身份。旧 candidate 仅恰好位于同一路径不够。

自动流程严格为：

1. 冻结候选源/二进制对应关系；保护全部非目标 JSON/owned SOL；prepare 全新 clone。
2. 启动该候选，HSR10tac 缺料预览；真实 DOM 点战备箱 toggle；ready 原型、四字段、铁匠/+7。
3. **只点一次投产**；校验真实成功回执及 exact acceptedPlan；之后依次 MK48、P50、整数对照真实 ready preview。
4. 打开背包，按 commit 物理槽验证 fresh strict snapshot 的 item/confirmProjection 与回执全等；读取**同槽同名卡片**角标并截真实 WebView2 图片。
5. safe save-and-exit；核对货币扣费、所有物品总量、消耗材料、完整非消耗装备实例、非参与槽位、输出落位/+7/lastUpdate/mods。伙伴、佣兵与暂存域在这条合成路线不得变化。
6. 只重启一次相同 identity；重复严格背包与角标读回；再次正常保存退出；整个 inventory/collection/余额逐字段与第一次持久化结果一致；所有非目标存档保持原 hash；通过现役 clone guard release，保留目标测试存档供后续审查。

自动成功状态是 **`CORE_ROUTE_PASSED_PENDING_LOCAL_CASES`**，不是完整 `e2e_verified`。输出在 `tmp/workbench-live-e2e/balance-summary/<slot>-<timestamp>/`：计划、source-runtime-coherence 原日志/JSON、两次进程身份、clone/保护集、真实 preview/commit、对应 DOM/PNG、三个目标存档截面、守恒核对与 release。原始回包含短期 token 和私有存档；留本机受控 tmp，issue 只回填裁决、必要脱敏字段与 hash/产物引用。

### 4.3 补充共享消费者：合并为一个会话，末尾一次重启

这部分由 Windows Agent 使用现役 `cf7-agent` MCP/Harness 做真实 DOM 操作；先 `web_snapshot`，再以当前 ref 点击。不要直接构造成功响应、调用内部业务 API 或把 eval 改成写权威。使用本次通过的目标槽，或由现役 clone 工具建立其**全新专用副本**。开始前离线 capture，末尾正常 save-and-exit 后再 capture；两次 capture 之间仅运行目标槽。

```powershell
node tools/workbench-live-e2e/balance-summary/audit-save.js capture `
  --slot "cf7_agent_428_<目标>" --out tmp/cfn428/shared-before.json
# 使用现役 cf7_session_start({runtimeMode:'isolated_candidate', slot:同一目标,
# allowHeadlessFallback:false})，验证返回 runtimeIdentity 等于核心路线；
# 完成下表所有适用真实操作，正常 cf7_session_save_and_exit({})。
node tools/workbench-live-e2e/balance-summary/audit-save.js capture `
  --slot "cf7_agent_428_<目标>" --out tmp/cfn428/shared-after.json
node tools/workbench-live-e2e/balance-summary/audit-save.js check `
  --before tmp/cfn428/shared-before.json --after tmp/cfn428/shared-after.json
```

capture 要求无运行中 Core，不会读到一半保存的数据；拒绝覆盖已有观察文件。所有权核对把位置从 inventory 移到 merc/pet/stash 看作同一个实例，完整保持 `name/value/mods/tier/shot/subweaponShot/lastUpdate`；v2 以外暂存版本、损坏 roster 容器和非规范集合数量拒绝而非忽略，因此选健康、已规范化 seed。未计入实例数的商城未领取权益、stash legacy 与 choiceOffers 精确保持不变；这些权益迁移必须另立 before/after 边界。`BaseItem.createFromObject` / `placeFullEquipment` 及 Merc/Pet 原样恢复均保留装备时间戳，本路线没有允许全局刷新 lastUpdate 的理由。`OWNERSHIP_CONSERVED` **允许合法“没有操作”的输入**，所以必须另附真实操作响应和领域状态变化，不能单独拿它签收。

| 项目 | 入口与最小前置 | 真正操作与接受标准 | 必留读回/私有恢复字段 |
|---|---|---|---|
| 佣兵候选/交付/取回 | `panel.open {panel:'team'}` →“佣兵”→选择已登记、未出战、无装备锁、等级 ≥30 的佣兵 → 长枪槽12；背包有本次 HSR10tac | 先看候选 `item.balanceSummary=1.5`，`eligible=true`、eligibleSlots 含12；点“确认交付”，背包源槽消失、该佣兵槽进入 custody；然后“取回”，背包恢复原完整实例，槽回 preset | 真实 `loadout_candidates`、`loadout_deliver`、`loadout_withdraw`；mercId/index/slotKey、source lease、loadoutRevision 单调 +1；保存路径 `save['4'][0][mercIndex][19].装备托管.slots['12'].item` |
| T800 候选/托管/撤回 | 同队伍面板“伙伴”，petId66，rank1 且等级≥30，未战斗、无已有托管；候选来自背包 | HSR10tac 合资格；其余长枪低等级锁原因正常，P50不出现；托管后源实例移走、weapon含摘要及冻结弹药字段；撤回后恢复全实例 | `equip_weapon` / `withdraw_weapon` 与 fresh `snapshot`；pet身份/索引、source lease；保存路径 `save.pets.宠物信息[i][5].托管长枪.item`；custody attrs 不得被重新创建成第二份 |
| 奖励暂存页/取回 | workbench 的“暂存物资”入口；seed 必须已含真实合法 v2 `ext.rewardInbox.entries` 的一件上述小数枪，且背包有空格 | fresh `stashPage` 能显示条目和摘要；选定一个 entry 点“领取”一次；entry数量/存在状态减少，背包出现完整原物品；存档总所有权不变 | storeId、commitRevision、entryId/revision、page/source ref、真实 `stashTake` accepted/blocked；只保留当前 query 签发的身份，不能复用旧 lease |
| 补充会话重启 | 所有普通写已成功并 settled | 同 candidate 再入目标槽，佣兵/T800 已撤回的状态稳定，暂存取回不重复；对应背包原实例仍存在 | fresh team snapshot、stashQuery/page、inventory snapshots 和落盘 JSON；非目标存档 hash 不变 |

若 seed 缺佣兵/T800/v2 小数暂存条目，先选或准备合规隔离 seed，再运行；**不要通过跳过条目把全案判绿**。本批核心 fixture 保留这些私有域，不强造雇佣/升级/奖励历史。准备已有 v2 stash 的最短安全方式是在独立测试存档通过现役奖励入库路径产生一件小数装备；若需要离线夹具，必须使用已验证的 v2 store/entry/schema 生成器与 clone guard，并在报告中标为夹具来源。当前交付没有任意编辑真实存档或绕过 stash 权威的命令。

可进一步压缩：同一个 HSR10tac 完成佣兵交付→取回、T800托管→撤回，避免重复建立五把长枪的持有状态；RPG28/RShG4 仅需要证明候选可投影及等级锁，不必为了覆盖摘要去升级/出战。核心路线保留一件 HSR10 在战备箱，若要观察它的佣兵候选，先经现役库存 UI 移到背包；不能假设候选读取战备箱。所有枪逐权重/边界/深层字段的机械排列已交机器门禁。

### 4.4 K 商城隔离目录与未知写

现役商品没有可用的小数 confirmed 目录时，运行真实 KShopProtocol/ItemCard 合同测试与 [test-kshop-recovery.js](../../tools/test-kshop-recovery.js) 的 coordinator 隔离夹具：合法 0.5 / 1.5 / 3.5 / -0.25，非法字符串与越界目录；保留无摘要兼容和严格非法目录拒绝。[run-kshop-harness.js](../../tools/run-kshop-harness.js) 另执行实际生产页面模块的浏览器回归；不能把其已有 UI 场景说成真实商城小数商品。商城工具的全量 corpus gate 与 Host sanitizer 测试负责常驻兼容。夹具不是正式商品表，也不是原生购买证据。

未知写的可执行控制注入在现役 Host / Web harness 中：`tools/run-team-harness.js`、`tools/test-character-build-stash-authority.js`、`tools/test-inventory-workbench-stash-source.js`、`tools/test-reward-stash-view.js`，以及同批 Host Merc/Pet/Stash/Crafting 测试。它们验证 timeout / delivery_unknown / malformed success、旧 snapshot、关闭/rebind 后锁存以及 fresh query 复核。这些已可在云端/浏览器运行的项不要转嫁给本机重新做根因研究。

独立隔离夹具的**准确命令**如下。仓库 `launcher/perf` 的 Playwright 依赖须按现有 lockfile 安装；Windows 浏览器 runner 优先使用 Edge。可复用同候选云端证据，只有需要核对本机浏览器差异时重跑整组；不要把无浏览器失败改为跳过后判绿。

```powershell
node tools/test-balance-summary-consumers.js
node tools/test-kshop-recovery.js
node tools/run-kshop-harness.js
node tools/run-team-harness.js
node tools/test-character-build-stash-authority.js
node tools/test-inventory-workbench-stash-source.js
node tools/test-reward-stash-view.js
```

上述脚本已经包含以下闭合步骤，不需要本地重新设计注入器：

| 现成探针 | 受控注入 → 单次写 → 拒绝重发 → 只读对账的现役步骤 | 必须看到的结果 |
|---|---|---|
| `test-kshop-recovery.js` 的 `fractional catalog can reconcile an unknown save, malformed summary cannot unlock or replay` | `createHarness` 令一次 save 返回 timeout；下一次 bulk 返回实际 coordinator 读取的目录与当前购物车；逐个换合法/非法 weightLayers；非法时调用已有 `retryReconcile()` | saveCount 始终1；初次 bulkCalls=1；合法目录解锁；非法目录保持 reconcileBlocked，再 query 后 bulkCalls=2、saveCount仍1 |
| `run-team-harness.js` 输出的 `team-merc-loadout-timeout` | 独立页面 `MockHost.mercDropResponseCmd='loadout_withdraw'` 丢一次返回，hold 一个 snapshot；点击真实 picker“取回”；超时后再点原按钮；释放被 hold 的 fresh snapshot | 锁存时 custody 不乐观消失，picker locked；withdraw 请求只增加1；fresh snapshot 到达才回 preset |
| `team-pet-reconcile-timeout / epoch / late / rebind` 与 Merc 同类场景 | 页面 MockHost 丢一次 mutation 回复，保留当前 epoch；注入旧 snapshot/旧实例和迟到 mutation，最后释放当前 fresh snapshot | 旧状态不解锁，跨 replacement 仍锁存；当前 snapshot 解锁，mutation请求数不增加 |
| `test-character-build-stash-authority.js` 的 pending stash case | 真 ItemUse/authority 发一次 stashTake；注入 `client_timeout + requiresReconcile`；尝试 finalize；先回 stashQuery `pending`，再通过 `reconcile()` 回 `committed` | 未知期间 canClose=false、无 finalize 请求；只读 query 查到 committed 后回调一次且允许关闭 |
| `test-reward-stash-view.js` 的 unknown page claim | 独立页面设 `fixture.unknown=true`，点一次“领取本页”；unknown时原按钮再次 click、切源和关闭均受阻；点“核对领取结果” | writes 数量固定；queries=1；当前 pending 操作结算后 idle；没有第二次 stashTake |

这些入口在隔离测试页面/测试依赖中，**不能复制到正式 WebView2 来冒充 Host 回包**。它们是现成可执行的受控反证，真实 native 注入状态见下一段。

**真实 native 的受控 unknown-write 探针是本工单必留项，当前为 `BLOCKED / NOT_RUN`。统一 agent harness 没有一个已核定、可直接复用的 Host/AVM1 write-response 丢包注入命令。** 本批未偷偷增加生产故障开关，也不把 DOM 模型注入冒充 native。其余正常路线可先执行；本地须先在独立隔离测试候选上落实“只丢指定一次响应”的受控调试入口并记录 exact callId，完成一次写→禁止重发→匹配只读权威对账后才能闭环。入口不可用时维持此阻断，**不得标 `e2e_verified`**，不能临时重放 commit、手造响应或把断电当等价证据；正式 runtime 不得为该探针而修改。

实际发生未知写时的规则已经具体：

- `MercTask`/`PetTask` 对可能已落地的坏写回执返回 `delivery_unknown`；前端进入 instance/epoch 绑定的 reconcile。关闭、切页或 panel replacement 不能清锁；只接受同 epoch、当前 session/owner 的 fresh snapshot，再检查实际 custody 与背包。
- 暂存保留 ItemUse `needs_reconcile`，只能通过 `stashQuery`/现役 `reconcile()` 读权威；adapter 不发第二次 `stashTake`。目标 entry/revision、最终库存和持久化结果必须相符。
- crafting 若可能已发送 commit，保留原 preview/token/acceptedPlan、owner/callId、现存 runtime 与隔离 clone。先检查库存、余额、材料及持久化状态，**不重试 commit**。本 runner 全部异常都退出为 `BLOCKED_OR_FAILED_RECONCILIATION_REQUIRED`，不走自动 cleanup/kill/rebind。

### 4.5 失败与离线恢复

`run-native` 失败时保留 `result.json`、可能存活的 corePid/sessionDir、clone lock/recovery 和现有 save；脚本只断开自身 pipe client，不尝试清 authority 锁。先读同一进程当前状态。未知写未对账前不要因关闭失败改用 force，也不要为了“重跑一下”删除克隆锁。

需要放弃该专用验收槽时，先完成权威查验并正常退出现存 runtime，再使用现役离线恢复工具，第一步只读：

```powershell
node tools/workbench-live-e2e/lib/offline-clone-recovery.js inspect `
  --slot "cf7_agent_428_<目标>"
```

按 inspect 真实返回的 lock/recovery SHA 与 status 选择 `restore-from-recovery` 或 `restore-record-only`；它们要求 exact digest 和显式 `--allow-offline-recovery`，并核查无 runtime。不能填写虚构 hash、去掉工具保护或恢复到 seed 路径。成功核心运行的 release 只释放保护记录，保留目标存档；不会把该次真实测试产物混入 seed。

## 5. 签收清单与停止条件

**自动化覆盖按工作流计算：** 核心合成/预览/库存/一次重启一条路线已写成可执行 runner；佣兵往返、T800往返、暂存取回与该补充会话重启保留真实 Agent 操作，机械存档/所有权核对已有自动工具。不存在“98 tests = 98 native cases”的换算。原生 unknown 注入未有现役可调用入口，单独保留状态。

Windows Agent 回填必须包含：候选源码 SHA、实际最新 main、full v2 frozen-source 验证、两次/补充会话 runtime identity 与 exact candidate path、真实各操作响应与截图索引、所有权/余额/材料/强化与重启结果、source及非目标存档不变、所有 `NOT_RUN`/失败原因。若 ready preview、integer control、任一共享消费者写后状态或守恒失败，判 `NO-GO`，不得宣布完整修复；仅核心通过仍为 `CONDITIONAL GO / pending shared native cases`。

正式发布、promotion、标准入口验收及关闭 issue 均不在此脚本权限内。只有本地真实闭环后才能将状态从 `candidate_executed` 提升到实际证据支持的 `e2e_verified`；`promoted` 与 `standard_entry_verified` 另依现行发布工单和维护者授权。
