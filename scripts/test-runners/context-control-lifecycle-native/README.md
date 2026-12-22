# #535 原生生命周期观测

此夹具通过现役 focused TestLoader 事务执行；不改生产卸载路径，不访问真实存档。源级断言和未知原生行为分别记录。初次云端交付：**CS6 编译 / FP20 行为 / 原生性能均 NOT_RUN**。

## 运行

在可用的 Windows / CS6 开发机、仓库根目录运行：

```powershell
chcp.com 65001
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-context-control-lifecycle-native-tests.ps1
```

入口复用 `scripts/test-runners/run-focused-testloader.ps1` 的备份、inflight marker、仓库/机器编译锁、Compile Target test、runId 和 scratch 恢复协议。不修改这些协议，不自行删锁、marker 或用户未保存文档。若被锁或不确定状态拦住，按现役恢复协议处理。

必须保留本轮 Compiler `0 errors / 0 warnings`、fresh TestLoader SWF、独立行为 trace 与完整 `CFN535_NATIVE|...` 行；只看到完成 marker 不构成通过。正常 runner 返回也不代表公共 teardown 已获批准。

本套件默认给完整类编译留 900 秒。异步观测另计时。冷编译超过旧默认 240 秒时，沿用编译说明的迟到回执和原件恢复流程。重跑需新鲜的 runId、编译器结果、SWF 与行为 trace。

`native_binding_replaced_before_dispose` 用真实 GLB、生产 init 和手工构造的激活态验证同 ref 先换绑定。应观测到旧令牌失效、后继安装存活、外部射击许可保持关闭。跨单位别名用例验证另一单位重新注册时不会撤销先前单位的令牌。上述观测均不代替实机关卡操作。

## 矩阵与证据级别

| 用例 | 真正执行 | 观察 / 断言 |
| --- | --- | --- |
| explicit_teardown_error | `DressupInitializer.teardownLifeCycles` | 一个业务异常不阻断其他 callback；重复入口不重放已清空列表 |
| teardown_list_replacement | 同一生产方法；回调内替换 callback list | 原始 `successorListLength`；旧栈能否影响后继表 |
| teardown_reentry | 同一生产方法；有限重入 | 原始调用顺序；owner 幂等并不等于公共入口可重入 |
| lifo_delete_earlier_explicit_event | 真正 `EventCoordinator` 对自定义事件的显式派发 | 前序 listener 被删除时重复调用情况；不是原生卸载证据 |
| lifo_reentry_explicit_event | 同一 event 实际方法重入一次 | 原始次序；有显式深度边界 |
| lifo_throw_explicit_event | 同一 event 方法抛错 | 传播与剩余 listener 行为；外层 catch 保证后续矩阵继续 |
| same_ref_label_reinstall | 真正 `GunLifecycleBinding`、`TaskManager` | 旧 binding/旧 parameters/旧 guarded listener 不影响后继 |
| context_actual_registry_identity | 真正 `ContextControlService.register/resolve/revoke` | A→B 激活、基础槽换入、identity/version 失配、只读解析、不误删后继 |
| production_owner_invalid_slot | 真正 `Cfx.initWeapon/ownsUnit/activationGuard/dispose` 与真实 MC | world identity、活单位 slot mutation、静默冷却与基础槽；只释放仍属于自己的 hand-fire lease |
| production_owner_late_unload_same_ref | 真正 `Cfx.unloadHandler` 工厂 + 同 ref 重新安装 | 旧闭包晚到不能退役后继 binding |
| remain_movie_business_retirement | 真正 `StaticDeinitializer.deInitializeUnit` | MC 保留、dispatcher 销毁、binding 退役与 businessDispose 是不同事实 |
| native_remove_baseline | 真正 `removeMovieClip(actor)` | onUnload 次序与 task 状态；基线装备列表不会自动执行 |
| native_remove_local_owner | 真正 remove + 独立 owner callback 机制对照 | 正常局部资源至多一次退休；这是独立机制探针，不代签炮台实际生产方法 |
| native_parent_remove_local_owner | 真正父 MC remove | child 回调是否触发、资源状态与父子次序 |
| native_same_path_old/new | 真正删除后同名字新 MC | old/new MC 比较、旧 binding 晚到；强制复制旧 context registry 但不复制其独立 identity 时拒绝 |
| native_remove_production_owner | 真正 remove + `Cfx.initWeapon` 安装的生产 unload callback | 真实 disposer 撤销控制、停 binding、移 owned world visual，卸载不写 CD |
| native_production_grace_after_binding_retire | 真实 context 撤销/射击 grace + TaskManager/GLB wrapper 先失效；随后真实帧派发 owner guard | 回收尾项继续使用原 guard；wrapper 已退役仍能归还自有 gate，且不写 CD/基础槽 |
| native_remove_throwing_callback | 真正 remove + 故意抛错 listener | callback 是否中断后续析构，outer catch 是否能观察；仅 OBS 不填 PASS |

夹具在四个原生帧后观察每个异步步骤，180 帧 watchdog。若现役 FP20 的 phase gate 还未完成，保留失败日志并调查，不把等待时间增大当作自动修复。MovieClip、EventCoordinator、LifecycleEventDispatcher、TaskManager、GunLifecycleBinding、ContextControlService、Cfx owner 方法和待审 teardown 方法均来自当前 checkout。

炮台 owner 用例通过真实 `initWeapon` 安装生命周期与 unload 闭包，但“已激活炮台 + 一个 owned world visual”的状态由夹具直接构造。它验证真实资源退役方法，**不声称验证实际 trigger 的付款、弹药、动画、声音或完整部署事务**；这些必须由生产回归与真实关卡验收另行覆盖。局部 owner 机制对照与真实 Cfx owner 的 trace 使用不同 case id，不互相代签。默认包 Cfx 类通过专用 TestLoader bridge 链接，不修改生产类接口。

grace 用例直接构造回收尾项并调用真实 `revokeControl(ref,true)` / `startPostRecallGrace`，将 slot 换掉后显式推进真实 TaskManager，让 GLB wrapper 先退出；owner guard 则等待真正原生 `onEnterFrame`，没有直接调用其闭包。此项记录 `tail_seeded=true`，不代替完整回收动画验收。候选 guard 仅在激活与回收尾项存在时保留，正常 idle 会自退。

## 性能入口

`ContextControlLifecycleNativeTest.runQueryBenchmark(resolve, scope, coldUnit, activeUnit, iterations)` 是默认不运行的 AVM1 microbench。调用者须传同一个真实生产 resolver 适配、先固定 fixture 数据；上限 20,000 次/批，先预热，再做 12 批 cold/active 的 ABBA 顺序。每批输出 query 数与 `getTimer()` 毫秒，不按函数调用时间推算实机关卡 P50/P95/P99。

开发机应另录同配置、同输入的关卡帧时和实例/订阅/任务/外部引用数量，基线/局部方案/最终候选交换次序。任何正确性失败、控制条目/任务持续增长、回调数量随循环累积均停止性能验收；若预算内样本的候选最差帧或 P95 退化超出重复测量噪声，先定位额外回调/MC 属性访问，不把 Node/Python 时间代签 AVM1。

## 公共 teardown 裁决

下列任一项没有证据即保持 NO-GO：完整影响面、业务结束与静默退役区分、原生次序/重入/抛错、同路径身份隔离、可回退、结构净收益。诊断中的基线反例应保留，不因 P0 局部炮台闭包完成而开启公共行为。
