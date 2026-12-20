# Arena authority portable contract

该项目链接生产 `ArenaAuthorityCatalog.cs`、`ArenaAutomaticRosterPlanner.cs`、`ArenaTask.cs` 和 `PanelBridge.cs`，不复制生成器或校验器。仅 Windows socket、日志、定制赛平台和 tooltip 平台表面由不参与竞技场决策的外壳替代；未使用的平台调用抛出异常。

从仓库根目录使用 `global.json` 指定的 SDK：

```powershell
dotnet restore launcher/tests/ArenaAuthority.Portable/ArenaAuthority.Portable.csproj --locked-mode
dotnet test launcher/tests/ArenaAuthority.Portable/ArenaAuthority.Portable.csproj --no-restore
```

仅运行生成器、资格与真实 Host 入场构造：

```powershell
dotnet test launcher/tests/ArenaAuthority.Portable/ArenaAuthority.Portable.csproj --no-restore --filter FullyQualifiedName~ArenaAutomaticPlanTests
```

设置 `CFN520_TEST_EVIDENCE_DIR` 为隔离输出目录可导出矩阵、真实生产预览样本和确定性 24 体命令。输出是云端证据，不提交游戏运行目录，不作为运行时真源。矩阵使用 4 个解锁集、每集 12 个种子（520000 + context * 100 + seed），每个成功可见计划实际经过 `ArenaTask` 的 enter 构造，按顺序核对成员、参数、报价、ID 与 generation。纯佣兵的 AS2 回包使用明确的协议夹具；它只证明原生缓存通道的身份与回包边界，不代签库存抽取、CS6/FP20 执行或刷怪。原生入口通过单独的 `NATIVE_HANDOFF.md` 验收。

## 旧断言迁移对账

旧 raw-auto roster API 已退出生产。保留不可达的旧校验器会重新制造第二份业务权威；对应断言改到生成器的源门和冻结 ID 的实际入场门。所有旧测试主题均有替代，不通过删去安全主题降低测试要求。

| 原测试 / 旧输入 | 现役测试与断言 | 实际覆盖边界 |
|---|---|---|
| `XmlAuthority_MaterializesCanonicalStandardAndHiddenQuotes` | 同名测试保留所有报价、段位、默认势力断言，增加 7:2:1；整库 `calibratedRosters` 投影断言改为字段不存在 | P5 XML 报价不变，公开角色计划移至 Host，浏览器不再收到标定目录成员 |
| `CalibratedRoster_IsKnownEnemyFilteredSessionScopedAndHostCanonical` | 同名测试验证真实标定源、源 ID、canonical 成员、session/card/generation 绑定、重抽失效及浏览器投影不可反改 | 静态标定目录 ID 被纳入每卡单份冻结计划；标定优先与原成员顺序仍保留 |
| `CalibratedRoster_RejectsUnknownUnitEvenWithRecomputedCatalogHash` | 同名、同真实变异仍必须在 Load 阶段拒绝 | 修改 catalogHash 不能使未知兵种变合法 |
| `Task_IgnoresForgedClientEconomyAndBuildsFlashCommandFromSnapshotCard` | `Task_RejectsForgedClientEconomyAndBuildsFlashCommandFromFrozenCard` 与 `Host_GeneratorToRealEnterDispatchCanonicalPlanAndForbidAllOverrideFields` | 伪造 expr/deposit/reward 现在先拒绝且零 dispatch，合法 ID 实际下发原报价；`Host_CustomPveRetainsTwelveEntryLimitAndCannotMintDepositOrReward` 实跑自定义 PVE 的 12/13 边界、佣兵拒绝与零经济 |
| `Task_RejectsUnknownOrStaleCardBeforeFlashDispatch` | 同名测试，另加 `Host_LateSnapshotCannotSupersedeLatestSessionAndMissingNativeScopeFailsClosed`、`Host_ExactNativePreviewAndLateGenerationGateProtectReadyPlan` | 未取得快照、未知卡、旧会话、旧世代、错卡、错误 preview ID / native scope 不能进入 |
| `Escalation_InjectsCanonicalPoolAndDropsAllClientAuthorityFields` | `Escalation_InjectsCanonicalPoolAndRejectsClientAuthorityFields` | 伪造 faction/pool/baseCount/maxWaves/经济先拒绝；合法计划注入同一纯化池与报价，原生逐波继续拥有生成权威 |
| `RosterAuthority_RejectsAmbiguousMercenaryAndForgedUnitVariant` | 同名测试 + `Eligibility_AmbiguousMercIdsExcludedAndLegacyFemaleProjectionPreservesEquipment` + `Eligibility_UnknownFactionAndExactParametersUseTeamProvenanceWithoutPollutingFactionPools` | 重复 mercId 全部排除；客户端原始 roster/等级/参数覆盖一律拒绝；真实源团队的参数与来源保留，不再误用势力池校验团队 |
| `DefaultUnlockedFactions_AvailableWhenKnownEmptyAndFlaggedForAs2` | 同名测试 + `Eligibility_DefaultFactionsAndSpecialSpriteCapArePreservedAcrossSeeds` | 已知集为空时僵尸/堕落城仍可生成，军阀不可见；allowUnknownUnits 仅由目录下发 |
| `SpecialUniqueUnits_ClampCapacityAndRejectDuplicateSpriteInRoster` | 同名测试保留通缉犯容量 3/部分解锁 2、爬升 5 波、大学容量 4；另对所有 fallen 势力与 24 种子查 sprite 上限 | 特殊上限仍按现役单波池消费者应用，未经复制为整场总量限制；客户端重复原始阵容被拒绝 |
| `EnterFormation_ForwardsCleanStandardSlotsAndRejectsMalformedOrNonStandard` | 同名测试保留全部畸形形状、坐标、重复索引、13 槽与非 standard 负控；合法与无 formation 真实下发 | 可用索引还受冻结预览实体数及首批 12 体限制；不允许站位落在替补索引 |
| 原 Web NPC / no-merc fallback 负控 | `Eligibility_RealNpcIdentityCannotBeUnlockedBySharedSpriteOrForgedProjectionFlag`、`Eligibility_MixedAndSyntheticFallbackExcludeProtectedAndNpcHumanMembers`、`Eligibility_ParameterNpcOverridesCannotEnterAutomaticPlans`、`Eligibility_NoMercSyntheticUsesOnlySmallTeamHumanTemplates` | 真实 units.NPC、源 npc、参数 NPC 独立保护；mixed 真实队伍与 synthetic 模板 fallback 都有正反控 |
| 原 Web 可见源成员与 Host 12 体校验脱节 | `SourceGroups_*`、`Host_RealArena9TwentyFourEntitiesReachCanonicalEnterWithoutTruncation`（seed 127）、`Host_RealRank10TwentyFourAndCalibratedPriorityUseNaturalUnlockGate`（seed 37）、`RealGenerator_ClosedPlansAcrossTenTiersHiddenUnlockSetsAndSeeds` | 12/13/24/32 实体不截断；真实全目录生成→Host enter；custom 12 与 13 拒绝独立保留 |
| 原 timeout 清 pending / 不验成功形态 | `Host_UnknownEnterSurvivesTimeoutProjectionClearAndMalformedSuccessUntilExactTerminal` | 同一实际超时 handler、未知成功、clear/reopen 不解锁；`Host_ConcurrentDoubleSubmitDispatchesExactlyOnceAndRetainsOriginalReceipt` 并发双提交仅一次 dispatch；`Host_DisconnectedDuplicateEnterRetainsOriginalCallbackUntilExactLateTerminal` 覆盖发出后断线、同 callId 重发、超时与晚到终态，连接状态不能将已发写入误报确定失败；只有 exact terminal proof 收敛；无 durable reconcile 冒充 |

根 `Launcher.Tests.csproj` 排除本目录的平台外壳，两个新/调整的 `Tasks` 测试文件仍由正式 Windows 全量测试自动收录。原有 `ArenaTaskTests` 的异常 backend callId 用例原样链接，未删除。

现场同档承重样本固定为段位 10、seed 37、真实全解锁集合仅移除 `敌人-拼命之王` / `敌人-方舟兽王`。这让两个标定组合按现役 known gate 自然不可用，不关标定、不裁生产目录。相同 seed 的全解锁正控必须恢复标定优先。该集合是代表性隔离测试条件，不声称是反馈玩家存档。
