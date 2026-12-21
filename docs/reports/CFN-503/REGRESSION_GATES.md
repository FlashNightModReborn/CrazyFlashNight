# CFN-503｜既有回归门与最短真实入口旅程

绑定冻结基线 `f568eaab27699bedbab6d2900ec5be61c3264739`。本页核对了现役 runner、模板和关键 suite 源码；**以下命令均未执行**。它们只供后续已获授权的原生实验或生产候选验证使用，不授予开发机占用、生产施工或发布权限。路线选择仍由 [ADR](ADR.md) 和 [decision-table.json](decision-table.json) 决定。

## 1. 先确认每个门实际证明什么

命令从仓库根的 PowerShell 执行；表内均省略 `-SkipCompile`，因为该开关只做 runner 静态验证。每次保留现役 focused runner 的独立 runId、fresh Compiler **0 errors / 0 warnings**、完整起止标记、全部期望断言、**32K retry=0**、原始 trace/output/errors 和 scratch 恢复证据。计数以冻结 runner 的 `ExpectedTracePatterns` 及本次输出为准，不从历史报告拷贝。

现役 runner 调用 CS6 测试链；runner 成功本身不代替本单要求的 **实际 FP20 player/version/hash、测试 SWF、代码模块及 RSL 来源绑定**。不同宿主、旧导出资源、静态校验或 mock 通过不能合并成 FP20 行为证据。公共执行、互斥、scratch 恢复合同见 [run-focused-testloader.ps1](../../../scripts/test-runners/run-focused-testloader.ps1)；本单的新证据格式见 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。

| 门与真实入口 | 已核实范围 | 不能据此签收 |
|---|---|---|
| **T 容器/技能**：[`run-skill-container-transition-tests.ps1`](../../../scripts/run-skill-container-transition-tests.ps1) `-TimeoutSeconds 600 -AsyncBehaviorTimeoutSeconds 300` | things0 真实技能时间轴、生产路由、area/AABB 与受控 BulletQueue 入队、手枪搓招准入；另含 `ComboTimelineContractTest` 七终结技 0/1/20 矩阵。现役主 suite 钉 **65**，旁路 suites 要正数且零失败 | 不是完整主角初始化、目标命中与伤害结算。该目录 README 的历史 26/27 不是本轮期望，也不是现役通过证据 |
| **M 位移时间轴**：[`run-movement-timeline-tests.ps1`](../../../scripts/run-movement-timeline-tests.ps1) `-TimeoutSeconds 300` | 先运行生成器 `--check`；真实发布素材中的小跳、闪现、战技小跳和拔刀术，左右面向、起手选择、起手后反向输入；34 条门 | `MovementDirectionTimelineTest` 将 Mover 替成记录端口，结束回调也为观察端口；不签真实碰撞位移、落地或完整生命周期 |
| **G 枪态**：[`run-gun-pose-contract-tests.ps1`](../../../scripts/run-gun-pose-contract-tests.ps1) `-TimeoutSeconds 600` | 调用 cfn-107 host 准备器；姿态/后坐力、指针协议、真实角色/装备 placement、持枪 token/矩阵/注册与复用 | `PersistentGunNativeTest` 的开火初始化及换弹提交为 sentinel；runner 自己仍输出 `pending=real-fire/reload-governance/visual/FP20-perf` |
| **R 射击/装填时间轴**：[`run-shoot-reload-timeline-tests.ps1`](../../../scripts/run-shoot-reload-timeline-tests.ps1) `-TimeoutSeconds 600` | things0 角色与真实长枪/双枪装填时间轴、物品 XML、生产射击/换弹/弹药；默认集合含 cadence、枪械师、手动输入、`AirHandoffTest`、StateTransition/Plan 等，并另校验 fresh cadence trace | 输入标志、库存和弹体出口为隔离端口；不能签物理键盘、完整 PVE 或全部 NPC。默认门通过时，无需为同一候选重复单跑其已含 cadence suite |
| **R 定向变体**：同一 runner 分别追加 `-Awp`、`-Hunter` | AWP 控制块与回跳/队列相位、移动同伴；Hunter 双枪追踪终结与恢复移动 | 二者互斥，必须分别执行；均只选定向矩阵，**不包含默认门的全部 suites** |
| **C 连携业务**：[`run-cfn396-combo-tests.ps1`](../../../scripts/run-cfn396-combo-tests.ps1) `-TimeoutSeconds 600` | 生产 Combo/ComboExecution/BuffManager 的消费、拒绝、回滚与身份合同 | `ComboContractTest` 使用 Object 单位；原生 VM 内的业务测试不等于真实 attach 首帧。需与 T 的素材矩阵配对 |
| **P 完整构筑事务**：[`run-character-build-production-lifecycle-tests.ps1`](../../../scripts/run-character-build-production-lifecycle-tests.ps1) `-TimeoutSeconds 600` | 真实 CharacterBuild owner、PlayerStatRefreshCoordinator、未改写的玩家模板刷新；数值/资源后验、Buff/dispatcher/碰撞/深度及完成证明 | 采用真实 **blank MovieClip**，库存/目录/存档/Web 回调为内存端口，没有 authored 角色时间轴、纸娃娃、射击或计时器推进；GEAR 仍需 E07 + G + R |
| **L 装备生命周期**：[`run-equipment-lifecycle-policy-tests.ps1`](../../../scripts/run-equipment-lifecycle-policy-tests.ps1) `-TimeoutSeconds 240` | 32 条配置准入、进阶/插件合成、模板保护、移除/重排 | 配置业务门，不是装扮物理退出。碰到 registry/挂点/生命周期安装，再配以下素材门 |
| **L 素材与 owner**：[`run-equipment-light-tests.ps1`](../../../scripts/run-equipment-light-tests.ps1) `-TimeoutSeconds 240`；[`run-equipment-light-asset-tests.ps1`](../../../scripts/run-equipment-light-asset-tests.ps1) `-TimeoutSeconds 240`；[`run-equipment-light-defense-tests.ps1`](../../../scripts/run-equipment-light-defense-tests.ps1) `-TimeoutSeconds 300` | 分别验证真实 MC 锚点/owner/卸载；实际 XML/SWF 经生产 loader 的安装/持枪/换弹/死亡；真实 BuffManager 的双持、基值恢复与同路径隔离 | 不等于全装备/全 renderer，更不签灯光观感、GPU 或弱机性能 |

独立精准时序入口为 [`run-shoot-reload-cadence-tests.ps1`](../../../scripts/run-shoot-reload-cadence-tests.ps1) `-TimeoutSeconds 240`，它在原生 VM 中手动推进时间轮；可用于先定位失败，不可替代 R 的真实时间轴。若修改共享计时轮、开火 owner 或暖机取消路径，再追加 [`run-fire-cadence-timer-tests.ps1`](../../../scripts/run-fire-cadence-timer-tests.ps1) 与 [`run-fire-cadence-warmup-tests.ps1`](../../../scripts/run-fire-cadence-warmup-tests.ps1)，均支持 `-TimeoutSeconds 240`。

完整命令示例（仅供授权后执行）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-shoot-reload-timeline-tests.ps1 -TimeoutSeconds 600
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-shoot-reload-timeline-tests.ps1 -TimeoutSeconds 600 -Awp
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-shoot-reload-timeline-tests.ps1 -TimeoutSeconds 600 -Hunter
```

## 2. 按实际改动选择最小组合

此处是**候选修改后的回归闭包**，不降低 decision table 对施工前原生因果证据的要求。基线与候选使用相同 suite/资源/参数，保留全部失败，不通过减计数、缩短矩阵或捕获错误后继续来获得成功。

| 子路线 | 必选组合 | 按改动追加；停止条件 |
|---|---|---|
| **AIR / A_AIR** | 本单 E01–E05/E08 的相关全组与候选复验；**T + M + C + 默认 R**。R 已含 AirHandoff/StateTransition，不另造同义单元门 | 改持枪保留/退休则加 G；改调度核心则加 timer/warmup。拒绝也撤旧来源、硬直提前落地、重复积分、旧 unload 清新 source、二段跳/jetpack 回归即停止 |
| **GEAR / A_GEAR** | 本单 E01–E04/E07/E08；**P + G + 默认 R + C**。必须保留四枪态、同槽替换、卸枪、双枪降级、只换衣与同 token 站走对照 | 碰到共享装扮引用、装备安装/拆卸、Buff 清理则加 L 组合；碰到构筑提交/库存权威再加 [`run-character-build-tests.ps1`](../../../scripts/run-character-build-tests.ps1) `-TimeoutSeconds 240`。HP/MP 绝对值、ready、事务锁、单向 Buff/dispatcher 重建任一退化即停止 |
| **SLOT / B_SLOT，或限域 D** | 本单 E01–E04/E06/E08；**T + M + C + G + 默认 R**；影响换装退出则加 P，影响 registry/挂点则加 L。保留 #167 的真实 area、两批 15/总段数及属性，不只检查动画存在 | 宣称全 consumer 的 B 必须覆盖火凤、前治安官等绕过 generic attach 的 owner；至少加下列两门并针对清册遗漏补原生 case。D 必须写明未迁移域，不能把有限测试改称全量证明。未知 slot、错 token 删除、父链/刀口/碰撞区偏移立即停止 |

SLOT 的特殊 consumer 入口已核实：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-huofeng-native-tests.ps1 -TimeoutSeconds 1200
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-former-sheriff-tests.ps1 -TimeoutSeconds 600
```

前者核对真实装备 XML、动作/朝向、AABB 去重及中断；后者覆盖特殊 NPC 原生过渡、受击与装填。它们仍不代表所有 legacy 模板。若改到托管单位/共享 DressupReferenceManager，追加 [`run-managed-longgun-tests.ps1`](../../../scripts/run-managed-longgun-tests.ps1) `-TimeoutSeconds 240`；其现役 suite 为 127 条托管逻辑并组合 DressupReferenceManager/EventBus，不采用旧文档的 126 条。

## 3. 标准入口与现场身份：最短人工旅程

机器门闭合后，在**批准的可丢弃测试数据和实际候选运行包**上完成下面一条公共旅程，并插入命中路线的短分支。记录运行包/main、shared/boot、things0/装备 SWF、player 身份和录屏；用实际游戏入口、键盘/手柄与现役装备 UI 操作，不用直接 goto 或探针注入代替。

1. **先证明正常基线。** 进入可稳定触发受击的场景，所用枪态站→走→站、首发和一次换弹正常；记录 HP/MP、装备 exact identity 与当前主角/世界身份。拳刀路线各保留一次正常普攻/派生与实际命中。
2. **复走事故最短链。** 长枪击倒接近落地时合法释放小跳或闪现，再进入一次正常移动/站立；分别观察无第二次输入的自然完成。若出现残留，先让当前单位横向移动、再移动镜头，区分随 unit、随世界或屏幕固定；记录其所属 parent、深度、普通 token、持续帧数和是否仍可产生攻击/碰撞。没有这些身份信息，现场根因继续标未闭环。
3. **只插入所选路线分支。** AIR：正常成功、资源/冷却拒绝、硬直/受身、一次二段跳或 jetpack 落地各保留正常对照。GEAR：通过真实 UI 做只换衣、同槽换枪、卸枪与双枪降级，核对完整刷新后的绝对 HP/MP、Buff 清理、枪态、首发和换弹；不能用裸 validator 代替。SLOT：拳/刀/技能/战技/跳跃/持枪之间作合法切换，核对父链、刀口/area 与实际段数；涉及火凤/特殊 NPC 时加入其实际中断/退场。
4. **走完生命周期出口。** 在动作或装填中暂停→恢复，再完成一次死亡/复活或关卡退出→新场景进入；复查当前 owner、body/registry/task/subscription 的有界回落与正常玩法。必要时重复同一短链，比较合法稳态，不能把 phase 内短暂重叠直接叫泄漏，也不能只隐藏残影后宣布物理清除。

**E09 的隔离 loop 不签完整场景、暂停权威、订阅清零或 GC/性能。** `case_end PASS` 只代表对应采集完成；低于事件/身份/负控要求仍是 INCONCLUSIVE。mock 仅验证编排与业务合同；上述每个现役原生 runner 都有明确替身端口与 consumer 范围。最终真实入口、现场事故身份和候选性能，分别保留证据，任何一项都不能由其他门的绿灯代签。
