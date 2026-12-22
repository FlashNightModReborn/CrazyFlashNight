# 上下文控制与装备生命周期合同

Refs #535。此文记录生产源码候选的职责和维护边界；原生编译、真实卸载顺序和关卡性能由本轮原生回执验收，源码差分不能代签。

## 1. 决策

基础 `主动战技` 是装备、插件、套装和形态的真实投影。炮台回收属于当前激活提供的临时控制，不写入或恢复基础槽。
`ContextControlService` 负责当前模式的只读选择；`WeaponSkillInputService` 负责输入锁存、动作邮箱与选中身份；实际费用、事件、冷却和资源释放仍由业务提交。

| 层 | 所有者 | 不承担的责任 |
| --- | --- | --- |
| 基础战技表 | 现役 loader、装备/套装投影 | 保存炮台部署前的历史快照 |
| 长时上下文控制 | 单位局部 `ContextControlService` | 短 TTL 请求、装备全量析构 |
| 单次动作意图 | 现役 `UnitActionIntentService` | 持续几十秒的能力注册 |
| F 输入/直接控制释放 | `WeaponSkillInputService` 和玩家模板 | 重新选择另一个技能代替已提交的技能 |
| 炮台业务 | `CfxAncientTurretPatch` + 原 `GunLifecycleBinding` | 自动调用全仓装备 teardown |
| 图标/Tooltip/资源提示 | `PlayerHudService`、`SkillResourceService` | 修复或清理战斗状态 |

最小单 owner resolver 是可行备选：单炮台成本更低，也能消除快照污染。当前选择上限四项的单位局部集合，提供不同模式、确定性优先级和独立撤销；不设置全局 registry、动态策略总线或每帧排序。输入分支复用现役服务，不另建持键/取消机制。没有第二个值得迁移的生产消费者时，不为证明抽象而迁移副武器或 D12。

## 2. API 与成本

源码：`scripts/类定义/org/flashNight/arki/unit/Action/Skill/ContextControlService.as`。

```actionscript
var token:Object = ContextControlService.register(
    unit, owner, mode, priority, display,
    isValid, canExecute, execute);
// callbacks: (unit, owner, token)
var selected:Object = ContextControlService.resolve(unit, mode);
ContextControlService.revoke(token);
```

每次激活创建新的展示对象和 token。登记失败返回 null，调用者不得继续部署。展示对象的 `isContextControl` 是不可复用标记；撤销后 `contextToken` 清空，不能把同一个 display 重新解释为另一激活。执行回调只在输入服务已消费动作邮箱后调用。

- 无控制：一次局部表检查，返回实时基础槽，O(1)。有控制：最多四项线性扫描，O(k)，不分配、不排序、不清理。
- 高优先级先选；同优先级先登记先选。撤销移除精确 token；释放 owner、unit、registry、selection 和函数引用。
- `isValid` 与 `canExecute` 必须是纯许可查询。无效/模式不适用可回退；适用但暂不可执行仍占有选择，不能穿透基础技能。
- 注册/撤销是冷路径。单位 identity、version、dispatcher 和 registry 必须匹配。provider 另负责装备 binding、world 和激活有效性。
- 纯查询不会回收失效条目；owner 必须显式 revoke。满四项拒绝新登记，不用 HUD 查询做隐式维修。

这些是源码复杂度/分配合同，不是 AVM1 加速倍数。候选增加了一次统一解析及活跃 owner 监听；需与移除的抢槽、全局扫描和动态 hook 一起进行原生比较。

## 3. 输入和事务

正常 F 保留持键等待冷却、尝试后锁存、松键重武装。部署那次长按不能立即回收，回收长按不能重新部署。输入先确定模式与 selection，再提交已有动作邮箱；消费和业务提交必须验证原选中对象、模式、输入代际和装备身份。

玩家模板的 `释放主动战技(expectedSkill, expectedMode)` 对普通技能保留原费用/原子业务合同，同时拒绝旧选择。许可回调返回后重验动作对象及函数；实际调用使用已选函数。`CfxSalvoPatch` 的现役包装透传 arguments。

直接 context 释放经 `WeaponSkillInputService.releaseUnit` 仲裁；`ContextControlService.execute` 是消费后的内部原语。普通脚本直接释放沿用历史合同，不借此改变 NPC 行为或增加玩家 F 限制。

上下文回收不进入普通技能付款事务、不默认发布 `WeaponSkill`。成功手动回收发布 `TurretRecall("空手")`；剑圣胸甲、统一钛合金61、装甲鞋、手甲显式订阅，复用原筛选、触发和计时行为，配对退订。超时/耗尽/卸载不会伪造该手动事件。手甲通过 `EventListenerComponent.trigger` 复用计时刷新，不能只调 `activate()`。

普通释放的资源提示 attempt 使用 try/finally 结束；异常继续传播，不宣称回滚已经发生的业务写入。正常非原子战技历史返回语义保持。D12 退出冷却和长枪副武器 F 快装保留原实现。

## 4. 炮台 owner 与退出

两款炮台共享此合同。正式 `攻击模式切换` 的长枪分支调用 `canSwitchToLongGun`；删除动态模式包装及其静态单位表。空手优先回收，其余合法模式的技能照常可用。

正式入口覆盖现役玩家模板及其复制路径，不宣称所有历史素材只有一个切换函数。旧联机女王/暴走敌人素材另有自定义函数；本轮审计其当前游戏导出、单位配置和生命周期 loader 资格，未发现可安装并触发这两款炮台的现役路径。工具专用素材有不同导出，不能混同运行闭包。以后给自定义单位新增炮台能力时，须一并接入正式模式许可与控制入口，不能只复制初始化函数。

| 资源 | 身份 / 释放边界 |
| --- | --- |
| 装备安装 | 原 `GunLifecycleBinding` + 捕获的 registry/dispatcher/version/world identity；旧 teardown/unload 闭包不能命中同 ref 的新安装 |
| 单次激活 | 新普通对象 token；`ref.activation` 与 `controlToken` 分离，控制撤销后尾项仍属于原激活 |
| 基础槽 | 炮台不写空手槽，不保存或恢复旧值；长枪真实装备技能同步仍合法 |
| context | end/dispose 精确 revoke；查询只判断有效性 |
| owner guard | 部署至回收尾项结束期间的局部 `onEnterFrame`；不依赖 GLB 被取消后的 tick，常态 idle 自退 |
| 回枪/短射击保护 | ref 局部队列与 token；回调后重验。同活单位失效只归还 exact-token 自有 gate，不强制回枪或提交 CD |
| 图像/隐藏枪/弹体 | 资源自身普通对象 marker；同名/同深度后继不归旧激活清理 |
| 最近玩家弹体 | world 局部有界列表，逐弹 entry marker；没有静态跨场景单位根 |
| 共享 CD | 正常结束与同世界明确装备 teardown 保留现役一次提交；旧世界、卸载、无效 owner 静默退役 |

`endTurret`/`dispose` 在外部调用前先认领状态；清理抛错不阻断其他独立资源退役。视觉移除、姿态/模式切换、CD 回调后核对捕获的 binding/activation，旧栈不能清新 hook、开新单位射击或发布旧回收事件。

`GunLifecycleBinding.runCycle` 在失效时先 retire 并 return，装备 tick 不再获得业务清理机会。局部 guard 因此覆盖部署和仍存活的回枪/保护尾项；不能在撤销 context 时立即无条件删除它。真正 onUnload 的派发次序和异常中断仍必须原生验证。

未改公共 `StaticDeinitializer`、`DressupInitializer`、`EventCoordinator` 或 `GunLifecycleBinding` 的生产行为。公共 teardown 的回调有共享 CD、模式恢复和后继列表写入等副作用；没有原生、影响面及重入证据时不全量接入卸载。套装基础投影恢复的既有风险另案处理。

## 5. 编译、回归与回退

`ContextControlService` 归属 `tools/asloader-modules.json` 的 boot 类集合。修改 canonical 类后运行模块生成器；roots/exclude 由生成器维护。框架已有 shared 类的方法签名变化会进入实际编译键，原生用现役 compile plan 决定重编集合，不手改 SWF 或固定宣称只需编一件。

源码差分及其适配边界见 [差分工具说明](../tools/context-control-lifecycle/README.md)。原生入口和矩阵见 [原生夹具说明](../scripts/test-runners/context-control-lifecycle-native/README.md)。新 fixture 不替代两款炮台完整部署实战、真实 HUD snapshot、声音/门户和帧时验收。

已有相关回归入口包括 `scripts/run-skill-resource-tests.ps1`、`scripts/run-player-hud-tests.ps1`、`scripts/run-player-hud-snapshot-tests.ps1`、`scripts/run-player-hud-wristblade-tests.ps1`。按实际受影响合同执行；不因本单增加无关 Host 全量门禁，wire schema 和 Host 消费实现未变。

回退必须作为一个源码集合：输入/template/Cfx wrapper、resolver、HUD/resource、四处显式事件消费者、炮台 owner 与生成 roots/exclude 一起回退并重新生成编译。不要只回滚 resolver 而留下新调用，也不要混用旧 SWF 和新 roots。原生失败先保留回执并停止合入/发布；公共 teardown 的 NO-GO 不随 P0 通过而自动解除。
