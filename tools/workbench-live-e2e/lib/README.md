# 双栏工作台 live E2E 共享证据原语

> **当前存档合同**  `launcher-observation.js` 导出 `FROZEN-v3`，提交和磁盘证据使用 v3。`runtime-module-journal.js` 与克隆准备仍为 v2。原有会话、进程、残留、锁和恢复记录继续使用 v1。下文 2026 年 8 月的验收结论只描述当时版本。
> 历史审计痕迹保留：前两轮终审先后 Reopened bootstrap own `loaded` 吞写 accessor、离线 resolver 只保存 `_resolveFilename` 却受动态 `_findPath` 影响，以及 artifact `sealedAt` 未与 seal checkpoint 重复标签精确绑定的问题。第三版 v2 已补 descriptor、完整 resolver machinery、隔离 path cache 与重复时间标签合同，并经不继承旧结论的独立只读复核取得 GO。该 GO 只冻结共享准入 API；Equipment Tuning、KShop、Crafting、NPC Shop 的 opener、命令白名单、selector、三元组、token、postcondition、真实输入和业务 verdict 仍必须由各自 runner/verifier 与 live receipt 独立证明。

## 1. 冻结边界

仓库内的准入模块如下。检查证据时须同时核对模块版本和对应 schema。

- `evidence-artifact.js`：canonical JSON、SHA-256、实体文件/目录、owned capture、连续记录证据；
- `control-contract.js`：request/ack、TTL、exact control set、可信 capability 与一次性授权；
- `runtime-guard.js`：candidate-before-mutation、隔离候选 identity、CDP 端口/进程/页面绑定、重启 identity；
- `clone-save-guard.js` 为 `cf7_agent_*` 空槽建立独占锁与恢复记录，核对只读来源及原有 SOL 字节，按业务快照创建独立 JSON，收尾时复核归属和状态。
- `launcher-observation.js` 用当前进程的认证 HTTP 会话取得日志边界，以 Host 回执和磁盘 JSON 验证提交，记录重启、进程与残留观测。
- `runtime-module-journal.js`（`FROZEN-v2`）：显式 module/artifact manifest、bootstrap preexisting cache 与 `Module.loaded` 生命周期、CommonJS 实际加载 journal、phase seal 与 terminal reverify。

`source-fingerprint.js` 与 `source-safety-gate.js` **均不在冻结准入面内**。前者固定导出 `ADMISSION_STATUS === "DIAGNOSTIC_ONLY"`，后者只保留为旧 KShop 工件的识别标记并导出 `RETIRED_DIAGNOSTIC_ONLY`；二者产生的工件都固定 `admissionEligible:false`。历史 KShop adapter 曾把 retired gate 当作必需准入证据且没有向新 CDP API 提供独立 trusted expectations，因此当时为 `NOT_ADMITTED`；该结论与旧 `50/50` 均保留为 superseded 历史。当前 KShop canonical `bootstrap.js` 已不再加载或消费这两个诊断模块，改为显式 module journal、production/actual-loaded closure 与独立 trusted expectations，离线 `--check` 为 `ADMITTED`；runner/verifier/self-test 直达入口继续 `NOT_ADMITTED`。按 2026-08-05 本地单机比例裁决，KShop current-tree 完整 feature Gate 通过即可关闭其 A3 离线责任，不再等待 KShop live mutation；任何正则/词法命中、未命中或递归 closure 都不得单独作为 admission 证明，也不得替代实际 module journal 与领域静态审阅。

冻结含义是：A3 各领域可以依赖已获 GO 的函数名、参数职责、返回证据和 fail-closed 语义；如需不兼容修改必须升对应模块的新版本，不能在既有版本下静默放宽。journal v2 的 manifest、checkpoint 与 artifact schema 均为 v2；v1 journal 工件不得冒充 v2 准入证据。共享冻结不替代 consumer 自身的显式 manifest、离线 Gate、真实旅程与独立终审。

## 2. 强制执行顺序

每条 live 旅程必须由领域 runner 显式编排以下顺序；共享层不会替业务 runner 推断步骤：

1. 以固定 `node bootstrap.js` 形态启动单进程 CommonJS runner；bootstrap 的首个 repo require 必须是 `runtime-module-journal`，且安装时 executing `require.main` 必须仍是同一 cache-bound `Module`、`loaded === false`；先建立 explicit module/artifact manifest，再安装 journal；`--require journal main.js`、直接 main、ESM 与 worker/子 Node 均不在该准入形态内；
2. 确认没有 Launcher/Core 残留，再通过 `resolveCandidateIdentityBeforeMutation` 解析并验证 isolated candidate；只有回调收到已冻结 identity 后才允许准备克隆；
3. 锁定专用新槽，稳定捕获来源和目标。目标已有 JSON、SOL、绑定历史、退役标记或归属记录时停止。`prepareDedicatedClone` 在写前登记恢复状态，并且只发布新的未绑定业务 JSON。`prepared_pending_release` 贯穿后续操作。
4. 启动 runner-owned candidate/CDP，取得认证 legacy HTTP session，并用实际 PID、可执行路径、start ticks、argv 证明它就是该 lifecycle；
5. 将一次完整 `/logs` 尾部固化为 terminal boundary，再执行领域 opener/preview/commit；任何遗漏、重置、尾窗缺口或多余相关记录都由领域 verifier 拒绝；
6. 业务面板关闭后、点击 `SAFEEXIT` 前重新封存日志边界。边界后须取得一笔 `attempt=1` 的 Host `transition` 回执，核对磁盘身份和原始字节。详见下方提交合同。
7. shutdown 后连续观测全局 Launcher/Core PID 集合严格为空，并证明当前 PID、candidate path、HTTP/socket/CDP 端口、ports rendezvous 与 credential 文件均无残留；
8. fresh restart 必须保持 candidate identity/closure 不变，同时 PID、attempt、process start、credential lifecycle 均更新；读回后再次安全退出；
9. 释放 clone 锁前重验只读 seed 全量集合、target 结束集合与归属；只有全部终验成功，`releaseDedicatedClone` 才能私有删除 exact lock（此刻 durable record 仍阻断 acquire），随后按 exact digest 删除 `prepared_pending_release` record，二者均确认 absent 后才返回 release evidence；module journal 再依次完成声明 phase checkpoint、SEALED（hook 保持且拒绝后续 load）、terminal reverify exact manifest/cache/loaded set，且每个 checkpoint/seal 都记录同一 bootstrap `Module.loaded` 的布尔状态并只允许 `false → true`；同步主模块可在 terminal restore 前保持 `false`，真实异步续程应观测为 `true`，最后才恢复原 hook 并留下 digest。

任一步失败都不得继续提交、重试业务写或悄悄重播种。若目标变更已经开始，`clone-save-guard` 始终留下 `mutation_in_progress`、`prepared_pending_release` 或 `manual_recovery_required` durable record；普通新 run 会被阻断。公共 `releaseCloneLock` 只允许释放 mutation 前且无 recovery 的普通锁，或已完成 exact manual recovery clearance 的 recovery 锁。进程硬崩溃遗留的旧锁不会被普通 acquire 或 `recoveryMode` 自动接管；`inspectCloneLock` 不创建目录，只返回 exact clone lock、recovery、owner PID/process-start 和当前 OS 观测，不授予删除权。

生产离线处置统一走固定根 CLI，并明确限定为本机单操作者、单恢复进程；同时运行多个处置 CLI 不受支持，也不是本地单机验收目标。`clearAbandonedNoRecoveryCloneLock` 只处理 recovery 已不存在、owner exact absent 的普通孤儿锁；`restoreAbandonedCloneFromRecovery` 只在离线状态且已证明目标原本为空、当前仍为本次未启动的原始业务种子、归属记录和准备摘要完全匹配时清理该种子。已运行、未记全、存在旧文件或内容变化的目标须保留现场，随后按“清 recovery → 清旧 clone lock”解阻。`prepared_pending_release` 的 lock-absent 清理失败只允许显式 `recordOnly`；其余状态必须保留并匹配旧 clone lock。每次 mutation 都要求调用方给出 exact lock/recovery digest 与 status，并在关键点证明 Launcher/Core exact zero。

## 3. 冻结 API

### `evidence-artifact.js`

- `canonicalJson(value)`、`sha256Bytes/Text/File(value)`：确定性序列化与 SHA-256；
- `assertExactDirectory(path, phase)`、`readExactRegularFile(path, options)`：拒绝缺失、非实体文件/目录和 reparse/symlink；
- `assertOwnedRunDirectory(root, runDir, ownedBaseRelative, phase)`、`ensureExactChildDirectory(...)`：`ownedBaseRelative` 必须是 root 内严格闭合、非空、无 `.`/`..`/drive/absolute 的实体目录，runDir 必须严格位于该 base 内；
- `stageOwnedCapture(options)` / `verifyOwnedCapture(options)`：只接受实体 PNG/JPEG/WebP/BMP 并在 owned run 内重算 bytes/hash；
- `canonicalRecordsDigest(records)` / `verifyCanonicalRecords(options)`：验证严格递增、边界闭合的记录切片。

### `control-contract.js`

- `validateControlRequest(request, options)` / `validateControlAck(ack, request, options)`；
- `verifyControlExchange(options)` / `assertExactControlSet(options)`：绑定 schema、requestId、step、transport、TTL、capture 与 exact request/ack 数量；
- `verifyCapabilityDecision(options)`：fallback 只能依赖调用方明确列出的可信、非 operator evidence；
- `verifyOneShotAuthorization(options)`：一份决策只允许被一个 exact request 与一个 exact ack 消费。

这些是中立 envelope；领域 runner 仍须绑定 action、browser sequence、Web callId、AS2 fid/callId、Host 日志窗口、token scope 与 postcondition。

### `runtime-guard.js`

- `resolveCandidateIdentityBeforeMutation({root,candidateRoot,assertNoRuntime,prepareClone})`：只使用 canonical `runtime-process-identity` 解析器，严格执行 no-runtime → 实体 manifest/metadata/Core bytes 校验 → clone callback；不接受 runner 注入 resolver；
- `validateCandidateIdentity(identity, candidateRoot)` / `publicCandidateIdentity(identity)`；
- `allocateLoopbackCdpPort()` / `withWebViewDebugEnvironment(port, callback)`：只为 runner 启动范围设置 exact debug port；
- `attestLoopbackCdpEndpoint(options)` / `assertRuntimeCdpBinding(binding, identity, trustedExpectations)`：绑定实际 listener、Launcher ancestry、exact port/user-data root；CDP client 固定连接 `127.0.0.1`，因此只对同端口 exact IPv4 listener 做唯一性与进程身份判定，不把另一个 WebView2 环境占用的 `::1` sibling 合并成同一 endpoint；调用方必须独立传入 trusted production URL/origin/user-data root/executable name，可选传入 exact executable path 与已知页面 content hash/bytes，API 不得从 binding 反填 expectation；
- `assertFreshRestartIdentity(options)` / `assertByteInvariant(before,end,options)`。

CDP 只承担被动观察和证据捕获。若 trusted expectations 未提供已知 content hash/bytes，共享层只证明“该受信页面 identity 下观察到一个 opaque content digest”，不证明该 digest 是 canonical 页面字节；若只提供 executable name 而未提供 exact path，也只证明 basename+Launcher ancestry，不证明 WebView 二进制身份。共享 API 不暴露页面、浏览器或输入对象，也不提供业务 opener。

### `clone-save-guard.js`

`saves/<slot>.json` 只保存导入前的业务快照。Host 首次导入后保留原件，在 `saves/slots-v1/<slot>.json` 持有带 `_store` 的角色。已导入角色缺少主档、绑定损坏或来源不一致时停止。磁盘提交与重启读回必须指向新根。

- `readExactSlot(root, slot)` 读取实际阶段对应的文件并复核原始字节。`soleSlotJson(set, slot, stage)` 在已封存集合中按 `input` 或 `current` 校验唯一专用槽位文件。

- `captureSlotArtifactSet({root,slot,appData,requireJson?})` / `captureStableSlotArtifactSet({...timing})`：把 exact APPDATA root 连同 JSON 与该 slot 所有 owned SOL 的 raw SHA-256、bytes、realpath 与集合 hash 一起绑定；APPDATA 缺失时失败，不把“无法枚举”写成空集合；
- `acquireCloneLock({root,slot,runDir,ownedBaseRelative,recoveryMode?})`、`assertCloneLockOwned(...)`、`releaseCloneLock(lock)`、`withCloneLock(options, callback)`：锁记录绑定 exact handle、owner PID/process-start；任何已有锁都会使普通与 recovery-mode acquire fail-closed；公共 release 不得删除任何已开始 mutation 或仍有 durable record 的锁；
- `inspectCloneLock({root,slot})`：真正只读且不初始化目录；返回 exact clone lock、recovery 的 present/status/digest，并附 owner identity、OS 当前 start identity 与 `owner_active/owner_absent/pid_reused`；它不是删除或并发接管 API；
- `prepareDedicatedClone({root,appData,runDir,ownedBaseRelative,seedSlot,targetSlot,lock,validateSeed?,transformJson?,transformId?,validateTarget?})` 在独占期间校验来源。默认 `business-snapshot-v1` 移除 `_store`、旧设置回执及已结算书局的 `lastRun` 链接，保留角色、奖励和结算历史。活跃或结算不明的书局拒绝分支。Host 首次读入后分配新的 `saveId`。
- `verifyClonePreparation({preparation,appData,verifyCurrentSeed?})` / `releaseDedicatedClone({preparation,lock,appData})`；
- `clearAbandonedNoRecoveryCloneLock({root,slot,expectedLockSha256,assertNoRuntime})` / `restoreAbandonedCloneFromRecovery({root,appData,slot,expectedRecoveryStatus,expectedRecoveryRecordSha256,expectedLockSha256?,recordOnly,assertNoRuntime})`：唯一生产离线处置原语；固定路径、摘要、owner 与 no-runtime 任一不符都保留现场；
- `readCloneRecovery(root,slot,allowMissing)` / `clearCloneRecoveryAfterRestore(...)` / `clearPreparedCloneRecoveryAfterOfflineRestore(...)`：保留为已恢复状态的低层验证/兼容原语，不是生产 operator 入口，不替代上述恢复事务与 receipt；
- `verifyArtifactSet`、`verifyCurrentSlotArtifactSet`、`assertArtifactSetInvariant`、`verifyBackupManifest`；
- `assertSourceSlot` 接受合法只读 seed；`assertDedicatedSlot` 只接受 `cf7_agent_*` mutation target。

共享层复核种子、独占锁、文件归属及 Host 提交。领域仍须自行证明业务操作、余额、物品和重启读回。

### `launcher-observation.js`

- `openAuthenticatedLegacyHttpSession(options)` / `waitForAuthenticatedLegacyHttp(options)`：读取 PID-bound credential，只开放 `GET status`、`agent_control` 的 `status/start/revealOk/cancel/shutdown`、固定 `AGENT_ENTER_COMMAND`、完整日志尾和 runtime identity 验证；
- `attestAuthenticatedLauncherProcess({root,sessionEvidence,runtimeIdentity,observeProcess?})`：用实际 PID/path/start ticks/argv 证明 `--project-root` 与 `--legacy-http-automation`，并证明未走 Agent Runtime admission；
- `normalizeLogSnapshot(payload,limit,capturedAt,sessionEvidence)`、`verifyLogSnapshot`、`createTerminalLogBoundary`、`verifyTerminalLogBoundary`、`recordsAfterTerminalBoundary`：snapshot/boundary 绑定 exact authenticated session digest、lifecycle、PID/start identity；final 必须同 lifecycle，且非空 boundary 必须保留至少一条可见 overlap，全部可见交集逐 lineNumber/text exact，因 reset/catch-up 或 2000 行尾窗而无 overlap 一律失败；“最后一条相关日志”不能充当边界；
- `verifyArchiveSaveEvidence` 从原始文件重算 `_store` 摘要。`verifyCapturedArchive` 复核已封存的会话日志与磁盘证据。面板关闭后新划定的日志边界里，`[ArchiveTask] Current JSON` 必须是与该主档完全一致的首笔 `transition`。允许重复记录同一结果。随后必须出现相同版本的 `[Router] SAFEEXIT accepted phase=save`。界面帧日志有抽样，不作为提交证据。
- `captureClosedExit` 在首进程退出且重启尚未开始时读取 `logs/launcher.log`，与首程 HTTP 日志逐行核对重叠区，再验证 `phase=check`。Router 对 `save` 与 `check` 分别计时，每阶段只接受 `0 ≤ elapsedMs ≤ 15000`。若游戏时钟未变，主档须保持原样。若游戏时钟跨分钟，允许同一操作的 `attempt=2` 直接后继，必须有匹配的 Host 回执和前版摘要。
- `verifyExitReadback` 将重启进程的就绪记录绑定到同一认证会话的日志。`save.admitted` 的角色身份、修订、提交与摘要必须等于退出确认后的磁盘版本。缺失状态或误用重启后的自动保存版本都要拒绝。仅当新认证会话内有唯一匹配的 `background` 提交时允许再进一版。两处允许的后继都要求同一角色和来源，除顶层 `lastSaved`、存储头及 `ext.dayNight.flowMinutes` 外的业务快照一致。缺口、异操作、乱序及单纯版本增长均无法通过。
- `startLauncherCandidate(options)`、`waitForAgentControl(session,options)`、`waitForRuntimeReady(session,options)`；
- `queryLauncherCoreProcesses()` / `assertExclusiveLauncherProcess(processes,authenticatedPid?)`；
- `observeRuntimeResidue(options)` / `waitForCleanResidue(options)` / `assertResidueClean(evidence)`：不仅检查期望 PID/path，还要求观测到的全局 Launcher/Core PID 集合 exact zero；
- `assertFreshAuthenticatedRestart(options)`：在 candidate identity 不漂移之外，要求新 PID、attempt、start ticks、credential file hash 与 lifecycle。

### `runtime-module-journal.js`

- `buildExplicitModuleManifest({root,requiredPhases,builtins,entries})` / `verifyExplicitModuleManifest(...)`：逐文件绑定实体路径、raw hash/bytes、repo/external scope、role、loadable/preexisting；固定 preexisting 只允许 `bootstrap → journal → journal_helper(evidence-artifact)`，外部模块必须使用 `external_*` role；builtin 使用 exact allowlist，`child_process/module/vm/worker_threads` 等必须标记 `high_risk_explicit`；
- `installRuntimeModuleJournal({root,manifest})`：只接受 journal 为 bootstrap 首个 repo require 的 `node bootstrap.js` 进程；安装时 canonical clone + recursive freeze manifest，并从 journal 首次求值时的基线绑定 `Module._load/_resolveFilename/_findPath/_resolveLookupPaths/_nodeModulePaths/_pathCache/_cache/_extensions/globalPaths` 与 parent `path.dirname` 的 own data descriptor、对象/函数/handler identity、extension key set、global path 值和 path-cache null prototype/标准字符串项；同时绑定 exact preexisting cache descriptor/Module identity/parent graph。executing bootstrap 必须精确等于 `require.main`，且 `loaded` 在该同一 `Module` 上始终是 own data descriptor：有 boolean `value`、无 getter/setter，`writable/enumerable/configurable` 均为 `true`；安装初值必须为 `false`，缺失、accessor、非标准 flags、初始 `true`、identity/cache/resolver descriptor 漂移或后续 `true → false` 均 fail-closed；
- controller 只暴露 `checkpoint(phase)`、`seal(phase)`、`reverifyAndRestore()`：每次实际 load 记录 request、cache-bound parent、resolved builtin 或实体 locator、首次 miss/后续 hit、load 前后 hash/bytes；load 前后、checkpoint、seal、restore 都重验完整 resolver machinery；每个 checkpoint/seal 同时记录 resolver machinery digest，并重验 bootstrap own data descriptor、记录其 boolean `value`，在同一 `Module` identity 上只允许 `false → true`；未声明 repo/external/builtin、cache 注入/删除/换对象、非枚举/accessor/symbol cache、resolver/hook/extension 替换、失败 load 均毒化；SEALED 后任何 load 都拒绝；terminal exact coverage 通过后才恢复原 hook；
- `verifyRuntimeModuleJournal({root,manifest,artifact})`：要求 runtime hook 已恢复，重算 manifest 当前字节、artifact/checkpoint digest、resolver machinery digest、event parent/file/builtin 语义、event prefix 与 loaded/cache set、ordered exact phase 和最终 coverage；file event 以记录的 parent 实体路径重算 request→resolved 时，先拒绝 `_resolveFilename/_findPath/_resolveLookupPaths/_nodeModulePaths/_extensions/globalPaths/path.dirname` 的 descriptor/identity 漂移，再把 `_pathCache` 同步替换为私有 null-prototype 空缓存完成解析并精确恢复原 descriptor，因此原 cache 中即使存在格式合法的投毒项也不能左右结果；重封后只换 request/resolved 任一侧均拒绝。verifier 还独立验证 `bootstrapLoadedAtInstall === false`、所有 checkpoint/seal/restore 字段为布尔值且全序列不存在 `true → false`，restore 必须与 seal 精确一致。

该 journal 只证明 **cooperative、单进程、固定 bootstrap、CommonJS 生命周期内经受控 `Module._load` 及 checkpoint/seal/restore 观测点的实际结果**。resolver 基线取自 journal 作为 bootstrap 首个 repo require 被求值的时刻；因此领域 bootstrap 静态审阅仍必须排除在此之前对 Node builtin/primordial 的预污染。基线建立后，所有公开可变 CommonJS resolver helper/表的替换都会拒绝，格式合法的 `_pathCache` 内容也不会进入离线重算；Node 内部不可见 resolver closure、标准 primordial 与验证时同一文件布局/package metadata 仍属于 cooperative 平台前提，布局或 metadata 漂移会安全地 fail-closed。preexisting 只能证明安装时 cache 快照，不能伪造此前历史 request/load；两个观测点之间发生又恢复的瞬时 `loaded`/cache/hook/文件换档仍不可绝对侦测；ESM `import()`、worker isolate、子 Node、`vm/eval`、`process.dlopen` 和恶意代码/动态输入绝对不存在均不在证明范围。领域 adapter 仍须提交显式 manifest、bootstrap 静态审阅、窄 capability 与 receipt。

所有 wall-clock timestamp 只要求是可解析的诊断标签，不承担先后排序或安全证明；系统时钟回拨不应误杀有效工件。唯一重复表达同一时刻的字段必须精确等值，因此 `artifact.sealedAt === artifact.seal.capturedAt`；修改其中任一项后即使重算 artifact digest 也拒绝。journal 的权威事件顺序来自严格递增 `sequence`，checkpoint 前缀来自单调 `eventCount`，生命周期阶段顺序来自 manifest 的 exact `requiredPhases`，seal/restore 一致性来自相位记录和 digest，而不是时间戳大小。

### 非准入诊断：`source-fingerprint.js`

- `buildTransitiveSourceFingerprint({root,phase,entrypoints,externalArtifacts?})`：自动把本模块自身纳入闭包，递归跟随 repo-local literal `require`，记录每个 JS/JSON 的 SHA-256/bytes；
- `verifySourceFingerprint({root,fingerprint})`：以同一 phase/time 重算当前闭包；
- `verifySourceFingerprintPhases({root,fingerprints,requiredPhases})`：要求 exact phase set 且全部 `contentSha256` 相同；
- `scanLiteralRequires(source,filePath)`：保守词法扫描器，仅供诊断与测试。

它能诊断许多 literal require 漂移，也会拒绝若干动态 loader 形态；但诸如拼接 computed `constructor` 的代码生成可逃逸词法扫描，因此所有结果固定 `admissionEligible:false`。该工具不得扫描/批准 `runtime-module-journal`，不得被 KShop 或后续 adapter 当作 admission gate。

即使诊断 closure 在各相位一致，也**不证明真实加载集、行为安全或没有合成输入**，更不替代 runtime journal、领域 source review、窄 API 和 receipt 中的 `physicalInputAttestation:false`。

## 4. 验证与非目标

生产离线检查/处置入口（不接受 `root`、APPDATA、runDir、备份或存档路径参数）：

```powershell
node tools/workbench-live-e2e/lib/offline-clone-recovery.js inspect --slot <cf7_agent_*>
node tools/workbench-live-e2e/lib/offline-clone-recovery.js clear-no-recovery-lock --slot <cf7_agent_*> --expected-lock-sha256 <sha256> --allow-offline-recovery
node tools/workbench-live-e2e/lib/offline-clone-recovery.js restore-from-recovery --slot <cf7_agent_*> --expected-lock-sha256 <sha256> --expected-recovery-sha256 <sha256> --expected-recovery-status <status> --allow-offline-recovery
node tools/workbench-live-e2e/lib/offline-clone-recovery.js restore-record-only --slot <cf7_agent_*> --expected-recovery-sha256 <sha256> --expected-recovery-status prepared_pending_release --allow-offline-recovery
```

`inspect` 只读存档/锁状态但会写一份审计 receipt；三个 mutation mode 每次 fresh 调用 `queryLauncherCoreProcesses()` + `assertExclusiveLauncherProcess(..., null)`，stdout 恰好一个结构化 JSON，成功 receipt 固定落 `tmp/workbench-live-e2e/offline-recovery-receipts/`。未知/重复/混合参数、缺授权、外部路径、active/reused owner、错误摘要或状态均拒绝。生产操作必须一次只运行一个 CLI；并发处置明确不受支持。

离线自测：

```powershell
node tools/workbench-live-e2e/lib/self-test.js
```

单测命令 `node -e "require('./tools/workbench-live-e2e/lib/self-test').runSaveTests().then(console.log)"` 只运行临时目录中的保存和离线恢复测试，包含两阶段回执顺序、超时边界、退出后继和重启自动存盘的因果验证。命令不依赖三套 UI 产品来源清单，也不授予 UI 集成验收结论。原 `49/49` 记录属于历史整套测试。

共享层明确不提供：领域业务 opener/命令、通用 Bridge send、页面/浏览器控制、业务 selector、三元组/token/postcondition 判定、通用 JS sandbox/恶意代码证明、自动重试未知写、自动恢复真实存档或任何“测试通过即部署”的结论。
