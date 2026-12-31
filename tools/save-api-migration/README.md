# SaveManager 存档调用点检查

这组工具复核生产 AS2 和 XFL 中的存档入口。基线从 `3e09d372c0` 开始，已按异步检查点和当前调用方更新。[原分层裁决](../../docs/裁决存档/SaveManager-API分层路线-2026-09-04.md)与[原收尾记录](../../docs/R1存盘API迁移收尾-2026-09-05.md)保留历史迁移依据。

## 运行

在仓库根目录执行以下命令。

```bash
node tools/save-api-migration/check-callsites.js
node tools/save-api-migration/test-callsites.js
node tools/save-api-migration/check-callsites.js --json
```

第一条命令读取生产源码和 `callsites.v1.json`，按函数或时间轴、调用表达式、结果消费、保护条件与出现次数双向核对。任一缺失、额外调用或合同变化都会非零退出。第二条覆盖错误 reason、重复调用、异步派单、配对副本、间接入口、场景清理的执行顺序等正反例。第三条输出机器可读报告。

## 扫描范围

- 扫描 `scripts/**/*.as`，跳过 `scripts/unused/`。测试目录、`*Test.as`、`*Tests.as` 与临时 `TestLoader.as` 仅检查 `getLocal`。定义和委托宿主 `SaveManager.as`、`通信_lsy_原版存档系统.as` 单独处理，两处宿主同样禁止旧同步保存、直接删档、商城单字段读写。退役调用即使被写进清单也会拒绝。A1 的测试还会核对 SaveManager 内两个退出检查点的参数。
- 扫描 `CRAZYFLASHER7MercenaryEmpire/**/*.xml` 和整个 `flashswf/**/*.xml`，包括 DOMDocument、LIBRARY、UI、地图和道具。可用时调用 `rg` 预筛文件，禁用 ignore 与用户配置。缺少 `rg` 时递归读取，读取失败会中断检查。
- XML 仅分析脚本 CDATA。注释和普通字符串不能顶替调用。扫描器支持跨行表达式、同一行多次调用和字面量方括号访问。运行时拼装的方法名、任意别名或反射仍需人工追踪。
- 单独检查 `dirtyMark` 赋真、恢复赋值和删除，核对 `markDirty`、`markDirtyForOwner`、`markDirtyRequired`（含 `_root.标记玩家物资存档脏()`）、`requestStrongSave` 及剩余 `packGameState` 的来源。`flushStrongSaveNow`、`flushDurableNow`、`flushBeforeTransition` 和原同步存盘入口在生产调用方均应为零。
- `getLocal` 和 `_root.savePath` 写入同时检查两个宿主。玩家槽只允许在启动握手和 `SaveManager.replacePlayerContext` 成功绑定存储后赋值。独立战斗夹具 `Cf6TurretNativeTargetProbe.initialize` 仅允许固定的 `cf6.field.combat.fixture`。本地读取仅允许 `ProjectileLightBenchmark`、`DynamicLightProfilesTest` 的光照回执，以及 `DogFormStorageProbeTest` 和 `FlashStorageProbeTest` 对 `cf7_env_probe_` 前缀及长度校验后的测试槽。所有位置沿用 `supportingCalls` 核对文件、函数和实参。

### 退役存档显示脚本

`3e09d372c0` 中以下三处显示块含 4 次本地读取和 3 次直接写槽。现仅保留美术，XFL 中两类调用均须为零。

- `CRAZYFLASHER7MercenaryEmpire/LIBRARY/UI重构/存档显示块.xml`
- `CRAZYFLASHER7MercenaryEmpire/LIBRARY/存档显示块.xml`
- `flashswf/UI/存档显示/LIBRARY/存档显示块.xml`

## 如何读清单

`callsites` 记录主调用，`physicalId` 标识代码中的一处调用，`callsiteId` 关联同一业务入口。`line` 仅供定位，检查器输出本次的真实行号。`supportingCalls` 按来源文件和函数登记共用提交点、标脏等辅助调用。重复调用保留相同次数。`counts` 中未列出的扫描类别预期为零。

| 处理方式 | 调用合同 |
| --- | --- |
| strict | 消费异步确认，或用专属回包传回结果。只有 `pending` 表明检查点已受理。|
| immediate | `requestSave(reason,true)` 请求立即处理，当前业务无需等待回执。|
| debounce | `requestSave(reason)` 合并排队，适用于可延迟的普通写入。|

`returnConsumed` 表示调用者是否读取返回值。A1 通过 `safeExit(params)` 派单，由专用回包携带证明。商城三个入口独立登记 reason，共用一个传入原资产事务的 `checkpoint`。A2 的六类奖励步骤和 A5 的三类拾取步骤分别按原操作续行。A6 的 `commitRewardCandidate` 由暂存区统一调用，`end` 的来源逐项登记。背包开包、自选两步、迁移、取出这五类 Web 操作必须传入面板回执标志。书架报名费基线在场景边界按需刷新，退款经暂存区统一提交。关卡返回通过原操作的完成通知收敛，等待状态来自 `hasPendingCompletion`。

`reasonId` 须在 SaveManager 注册。动态 reason 需要核对每个上游分支。修改函数、参数、结果处理、调用次数或目标产物前，先确认业务需要的确认方式，再更新相关记录和测试。禁止用扫描结果自动刷新期望值。单纯插入空行或注释无需改清单。

## XFL 与产物

C3 的主库与独立 UI 必须保持相同 API、reason、dirty 守卫和返回消费方式。C1、C2、C5 已移除的主库副本在 `retiredMainCopies` 保留来源和移除记录，一旦文件恢复就必须重新核对。C4、C6 各有一个来源。旧商城改购物车只请求 `shop.cart_edit`，关窗请求 `shop_legacy.close`，禁止恢复单字段写入和读档。

`liveState` 区分已定位入口、证据不足、疑似旧入口与已证实退役。`live` 和 `mainCopy` 作为副本角色只说明源码位置。判定实际业务可达性仍须检查现役入口与编译依赖。历史产物快照保留在 `baseline.swf`，可用 `node tools/save-api-migration/check-callsites.js --verify-swf-hashes` 显式对照。源码扫描通过不能证明现有二进制已更新。

发布验证使用对应 SWF 的真实 FFDec 帧脚本导出目录。

```bash
python -B -X utf8 tools/save-api-migration/check-published-scripts.py <swf> <export-dir>
```

脚本按时间轴引用与 linkage 导出根计算本地可达符号，对照实际 API、reason、立即请求参数和出现次数。未引用与运行时共享导入分别列在 `sourceOnlyDetails`。编译、产物核对、真实 Host 联调和人工体验各自记录证据。
