# CFN-503｜生命周期与消费者清册

本清册绑定 `f568eaab27699bedbab6d2900ec5be61c3264739` / tree `8ee6707c589da01860282f8843ce1f5a7ff46956`。
证据层级为源码普查与人工审计；没有把调用点命中、XFL placement 或 mock 结果解释为本轮 FP20 实验。
同名解析、延期删除的适用范围、#503 残留物身份仍由 E01–E07 决定。

## 1. 覆盖、复跑与限制

唯一机器清册为 [inventory.json](inventory.json)，词法调用点为 [call-edges.json](call-edges.json)。
复跑入口接受显式仓库与输出路径，不创建工作树、不编译、不执行游戏、不改生产源码：

```bash
python docs/reports/CFN-503/tools/inventory.py --repo . --out docs/reports/CFN-503 --revision f568eaab27699bedbab6d2900ec5be61c3264739
```

本轮读取冻结树的 **88,515 / 88,515** 个输入（2,722,824,556 bytes），其中 AS2 2,485、XML 86,029、模块 catalog 1；缺失物化文件 **0**、源码 blob 漂移 **0**。XML 结构成功解析 85,916 份，110 份空 XML 单列，3 份源库 XML 留有明确解析缺口。没有因 `rg` 的 ignore 规则漏掉 git tracked XML。

| 机器产物 | 本轮规模 | 解释 |
|---|---:|---|
| 有匹配调用点的非测试文件 | 5,524 | 每文件保留冻结 blob 与行号；不是运行时可达函数数 |
| 词法调用/事件/身份/写入命中 | 33,617 | native API 13,772；event 18,061；owner call 324；facade call 834；air/identity 134；unit write 449；rename 43 |
| XFL 候选 | 545 | 包含源库/装配库重复资产与 26 份测试/历史 host；315 份名称/linkage 命中容器族 |
| `man/container/__pistolLower` placement | 2,251 | 跨全部候选资产，不是某个单位同时在场的对象数 |
| 未静态求值的 attach/goto 候选 | 3,177 | 保守动态参数标记；完整行号留存，不能按命中数推断 bug 数 |
| 注入清册 | 41 manifest 输入，25 份有 include | 另保留 resident/shared/boot 的完整 class catalog |

结构解析缺口全部位于 `flashswf/arts/new/收割者无人机/` 源库：`DOMDocument.xml` 第 86 行和一个 `sprite 96 (...)` 的首行含非法 token；`MobileSettings.xml` 的字节为 ASCII，却声明 UTF-16。工具遵守编码声明，故将后者保留为失败，不修改其生产输入。三条各自的完整路径、blob 和错误均见 JSON；前两者仍完成脚本词法扫描，第三者是无脚本的移动设置元数据。`ComicTool/equipment.xml` 的 GBK 声明已正常处理。

因此生成与新鲜度核验在此冻结树上预期返回 **2（已知结构缺口）**；不得把它包装成全绿。`missing=0`、`drift=0`、`stale_outputs=[]` 与这三个结构问题是不同维度。`--check` 不写文件，返回 3 才表示已有 JSON 不新鲜：

```bash
python docs/reports/CFN-503/tools/inventory.py --repo . --out docs/reports/CFN-503 --revision f568eaab27699bedbab6d2900ec5be61c3264739 --check
```

输入路径+blob 清册 SHA-256：`3a5a50ab20cf7f74084f952e601fd6bf38e46b52bd3501a0e6df134cc8b7c104`。完整 88,515 条输入可由命令重建；仓库只保留摘要和相关调用点，不附一份冗余巨型路径表。 开发机不必为每个原生 case 重扫 2.72 GB；本扫描只在冻结基线、扫描器或清册输入变化时复跑，原生复跑按夹具自身的构建与证据身份门禁执行。

工具自检在两个独立临时 Git 根目录生成逐字节相同结果，并覆盖注释/字符串负控、CDATA 与 placement、声明 GBK、空 XML、新鲜度检查、源码漂移、稀疏缺文件八项；均为 Python 工具功能检查，**没有原生 AS2 执行**。


扫描域是冻结树中 `scripts/**/*.as`、`scripts/**/*.xml`、`flashswf/**/*.xml`、主工程 XFL XML 和 `tools/asloader-modules.json`。
注释和字符串中的 API 文案不算调用点；XML 只把 `script` 的 CDATA 当作 AS2，另外解析 linkage、man/container placement、标签与 Include。
测试/历史夹具单列计数，源美术库与装配 things 库保留各自路径，不把两份文本当两个在场实例。
脚本遵守 XML 自带编码声明，记录非 UTF-8 解码；空 XML 单列为无脚本/placement 的输入。它同时保留未物化文件、不可解码或畸形 XML、工作区漂移和动态参数调用。退出码 2 表示普查存在缺口，不解释成生命周期缺陷。

这是词法消费者索引，不是全程序静态可达性证明；动态成员、`eval`、由装备/技能数据拼出的名字、运行时替换的门面、旧 SWF 都需要原生观测。
`inventory.json` 中 XFL depth 明确标为原生待测，不能用 layer/index 猜 AVM1 深度。
原始清册包含与身体生命周期无关的 UI/FX `goto/play/remove`，下表给出人工收窄后的生产责任域。

## 2. 容器族与真实入口

| 消费者族 | 挂载/显示入口 | 身份、复用与退出 | 失败/兼容边界 |
|---|---|---|---|
| 主角静态站/跳/受击/击倒/倒地 | 主角 XFL placement；`StateTransition` → `gotoAndStop` | `unit.man` 资产接口；静态退出交给时间轴；不能以路径引用充当跨卸载身份 | `#167` 动态/持枪交接改名保护已存在，静→普通技能是否需要扩展由 E01–E04 判定 |
| 主角技能 | `技能标签跳转_旧` → post-goto job → `ContainerAttachAction.attach(skill)` | `man`/depth 0；init scratch 标记动态；`ComboExecution` 普通 Object 仅覆盖其执行域 | 现役非 OK 已 `recoverMissingSkillContainer`，不是旧注释声称的无限 silent continue |
| 战技，包括明确声明 container 的非男主角单位 | `战技标签跳转_旧` → `状态改变("战技")` → `attach(battleSkill)` | 同步返回本次实际 MC；共用浮空/结束清理 | 缺 linkage 返回 undefined；不能直接照搬技能 post-goto 异步/回执语义 |
| 空手与兵器普攻/派生 | 各自路由、强制 container label job → `attach(unarmed/weapon)` | depth 0；同帧 skip 标记；派生跳 `JumpDeriveAction`；自然末帧 `completeAnimation` | 缺资源 abort；普通刀换装出口有专门 capture/incompatibleBladeExit，不可泛化清场 |
| 手枪搓招 | `ContainerSpec.KIND_PISTOL_SKILL` 对应路由 | depth 0；方向守卫与结束/受击交接 | 缺资源 abort；不能抑制方向恢复或把拒绝当接受替换 |
| 主角四枪态 | `PersistentGunMan.enter` → `attach(firearm)` → native 首帧 initialize | 普通 Object `__gunPoseToken`，装备 exact refs，rig ready/disposed；同模式站走及重复请求可复用 | 缺 linkage/init 只单向回退一次；卸枪/换枪后装备身份失配要单列 E07 |
| 牛仔静态枪上身 | XFL 静态上身 → `initializeCowboy`，另有 `__pistolLower` | 同样 token/rig，但上身并非通用动态 depth 0；下身标签/坐标合同独立 | 不可用“所有 persistentGun 都动态 remove”改写；长枪等现役分支各自审计 |
| 火凤动作与冷兵器跳 | `HuofengAction` / `HuofengNative` 直接 `RoutingRuntime.attachMovie` | 独立 action/snapshot token；精确 owner 检验后才可查 depth 0；独立 retire 名 | 绕过 ContainerAttachAction；禁止再建立一份互相纠错的权威，D 路线可先保持这条已有域 |
| 前治安官特殊 NPC | `FormerSheriffController.changeState` + 四个 Runtime.attach 调用 | 自有 state/phase/action；动态 man 直接 remove，技能/战技共用部分 cleanup | 绕过 StateTransition 与 ContainerAttachAction；若 B 宣称全量必须包含此域，不能只修改主角通路 |
| 旧女模板、普通 NPC/佣兵等 legacy | 非主角-男技能默认旧 `man.gotoAndPlay`；战技可选择 container | 作者 XFL 及各模板继续持有父级与标签合同 | #107 的主角/牛仔验收不覆盖所有 legacy；有限隔离应明确不迁移范围 |
| 单位/世界卸载 | `StaticDeinitializer`、场景 teardown、装备 lifecycle teardown | 先撤动作身份；清 Buff 后毁 dispatcher；世界/单位独立身份抵御同路径替换 | 不在旧卸载回调上重新定位新 unit；不为了“修残影”重复结算死亡/奖励 |

注入真源不是散落 include 的数量：`frame2` 有 f2_2（空中/技能）与 f2_3（战技/拳刀），`frame36` 含升空/玩家模板；
`_definition_frame*` 和 `_collapsed_frame` 是该编译体系的派生视图。冻结 `tools/asloader-modules.json`（blob `635d99191153ae9e7129121e7224c47b8af1042f`）给出的实际归属是：`PlayerStatRefreshCoordinator` 与 `RoutingIntent` 在 shared（`scripts/asLoaderShared.swf`）；`StateTransition`、`RoutingRuntime/Lifecycle`、`ContainerAttachAction`、`JumpDeriveAction`、`PersistentGunMan`、`DressupReferenceManager`、火凤及前治安官控制器在 boot（`scripts/asLoaderLogic.swf`）。resident 仍是 `scripts/asLoader.swf`。正式施工必须按所选文件的模块归属与导入面决定编译闭包，不能只编 asLoader 壳。

## 3. 所有权与必要清理

| 责任 | 当前 owner / 退出边界 | 后续施工必须保留 |
|---|---|---|
| 路由决策与逻辑/显示标签 | `StateTransitionPlan.snapshot/build` 与 `StateTransition.apply` | flying-run 拒绝、job 清理、持枪 pose-only 复用；接受替换后才撤旧业务 |
| 连携消耗/引爆/回滚 | `ComboExecution` 捕获普通 Object 和 BuffManager 身份；before/afterAttach、finishCurrent | 已接受替换与卸载准确一次结束；失败 attach 回滚自己的实例；不能重复采层或恢复旧 Buff |
| 容器自身任务、射击、换弹 | `PersistentGunMan.retire` / rig.dispose、ShootCore/ReloadManager | 同步退役与幂等 dispose；迟到旧 callback 不删新 hook；不能让“保持姿态”延续旧枪射击任务 |
| 物理积分 | 每单位 `__air` 和 EnhancedCooldownWheel 的 `__air.step` | 单次纵向积分；`fastFall > knockback > 普通混合来源` 的实际执行优先级；新接管后再让出旧来源 |
| skillFloat | `source={floatFlag,man,hover}`，man 保存 source | `handleFloat` 比较来源对象；jump/natural 合法交接、悬停、二段跳不得靠清空 sources 粗暴消除 |
| jumpFloat | source 保存 man；`__jumpUnload` 用函数身份拒绝过期卸载 | 旧跳跃不得撤新跳；跳跃提前动画结束不得截断有效空中轨迹 |
| fastFall | man 上 `__fastFallBinding` 捕获 air/source | 旧 unload 只删绑定来源；落地先删旧来源后 `man.play`；回调可开新来源，停止轮前重验 |
| knockback | source 只保存 man；启动时 onUnload 捕获 unit，无来源身份 | E05 专门测迟到旧 unload 清新 knockback/无敌/浮空；不能仅按 state 字符串判断合法性 |
| jetpack / naturalFall | 独立来源；jetStepDone 防装备驱动同轮重复推进 | 正常飞行、特殊技能悬停、自然落地接管保持原行为，不被通用动作取消误清 |
| 装扮挂点/可见引用 | `DressupReferenceManager` 的 registry entry owner、placement identity、manToken | 规范引用交接与精确自身条目移除；registry 数量不是物理 body 数；父级固定拓扑不是可随意增加宿主的接口 |
| 属性/装备事务 | `PlayerStatRefreshCoordinator` 的 body/world/context ticket，StaticInitializer 清生命周期、Buff、dispatcher | #448/#488 单向重建、HP/MP 绝对值和故障锁保留；E07 不应绕开它们制造一个“只换外观”的假路径 |

## 4. 风险排序与独立反证

### P0：不同来源的撤权时机未形成同一合同

`RoutingLifecycle.handleFloat` 117–140 行确实读取 knockback 以判断 rising，但只显式交接 naturalFall/jumpFloat；
空中控制器 422–458 行的 kb 分支可在落地时改单位状态；启动击飞 804–814 行的旧 unload 无条件改单位浮空/无敌并关闭当前 knockback。
这三个源码事实足以要求 E05，却不足以证明实战中必定存在同 phase 的那次抢占。
尤其 `设置源` 可立即启动 `_tick`，先关旧源导致停轮再启轮可能新增同帧积分；只加 `closeKnockback` 不构成正确方案。

### P0：动作结束的第二次 remove 与新动作同路径重建

`completeAnimation` 先调用 `unit.动画完毕()`，后 `man.removeMovieClip()`；JumpDeriveAction 也先改状态再 remove。
现有 `StateTransition` 的唯一退役名可能已经保护其中一些动态路径，不能仅从“重复 remove”推定它正在删新身体。
E02/E03 必须同时证明旧 token、物理寻址和删除请求目标，之后才能删除冗余收尾。

### P0：部分回调隔离只覆盖连携身份，没有覆盖单位级副作用

`bindEndCleanup` 捕获了 `clip.__comboExecution` 并准确 finish，但随后仍无条件改 `无敌`、big/small state、武器加成、发布 `skillEnd`。
`bindContainerEndState` 同样在 unload 改单位状态；`suppressOldManUnload` 直接覆盖整条函数。
问题不是“所有 onUnload 都要禁用”：要分别把必要业务结束、旧资源释放、对新单位状态写权归给正确 owner，随后才裁剪 suppress。

### P0：卸枪的逻辑/显示标签与持枪 token 失配

`validateAttackMode` 1323–1345 行可将逻辑改为空手，却不改 `__stateGotoLabel`；装备刷新 244 行优先用旧标签，协调器 367–369 行裸 goto 后执行事务 job。
rig.live 又依赖模式、装备 exact refs、unit.man 与 token。源码成立的是存在独立交接缺口，尚不能宣布所有装备都会冻结、所有换装都会复现。
已有兵器专用出口并不覆盖持枪；E07 应保留只换衣、同槽枪替换、卸枪、双枪降级四类区分。

### P1：全量槽位改造必须覆盖绕过通用 attach 的消费者

前治安官有四处直接 Runtime.attach、两处独立动态 man 删除；火凤动作与冷兵器跳也直接挂载。
只在 ContainerAttachAction 写 `unit.__dynamicMan` 会得到不完整的“权威”；再把 self.man/该字段/depth0 任意命中即删除，会扩大误删面。
优先比较主角已知动态域的 D 与精确 token/slot 的 B；牛仔静态上身不能自动归入相同物理槽位。

### P1：旧文档/Mock 和原生事实不可合并

MockMovieClip 在同步 remove 时立即清 parent 并派发 callback；attach 同名时主动 remove 旧 child；goto 只递增 epoch。
它能测试编排，但没有实现 FP20 phase flush、同名静态/动态并存或引用重定向。
ContainerSpec / ContainerAttachAction 的部分 missing 注释也滞后于当前 consumer：技能现役已恢复，战技现役会短路。
不得修改生产以迎合这些模拟假设。

### P1：事故身份未封闭

文字反馈没有说明残留随 unit 平移还是留在世界原地，也没有玩家包身份。即使 E06 找到同 unit 重复 body，也须排除夹具停帧、人工双挂或旧 runtime。
世界独立对象/尸体/其他单位/FX 不因本次源码清册而被排除；若现场证据指向它们，#503 应走单独局部路线。

### P1：XFL 两条独立线索成立，但不预定生产改动

主角-男 `index=1` 的容器帧只有 container placement，没有本帧 `stop()`；当前路由使用 `gotoAndStop`，因此这不自动证明会越帧。
只有原生轨迹证明某个合法 `play` 会滑到 index=2 空手站立，补 stop 才进入最小闭包。
`sprite/Symbol 144.xml:81` 的活代码确有 `空手战立`（69 行同文在注释），其后继续走回旋踢路由；可独立验证标签错误，不能把它当作小跳残影根因。
主角倒地 placement 的 unload 仍无身份地清 `倒地/无敌/防止无限飞`，应纳入 E05/E06 迟到回调刺激，不能只修改升空函数的击飞回调。

## 5. 逐点来源与最小回归闭包

以下行号均指冻结基线；机器 JSON 每个文件带对应 blob，避免后续 main 漂移让行号失义。

| 文件 | 关键范围 | 核对用途 |
|---|---|---|
| `scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransition.as` | 21–98 | snapshot、撤权、改名、删除、goto、持枪复用/job |
| 同目录 `StateTransitionPlan.as` / `StateTransitionCore.as` | 31–63、99–164 / 25–88 | 动态判断、同态请求、拒绝/pose-only；Core 没有原生身份真值 |
| 同目录 `ContainerAttachAction.as` / `ContainerSpec.as` | 49–96 / 29–98 | 六 kind 真值、统一 man/depth0、缺资源与连携回执 |
| 同目录 `RoutingLifecycle.as` / `RoutingIntent.as` | 83–141、168–217 / 29–50、69–147 | 结束、air 交接、刀换装、suppress、同步 job |
| 同目录 `JumpDeriveAction.as` / `RoutingRuntime.as` | 26–34 / 10–39、86–140 | 状态变更后 remove；冻结 adapter 与测试注入面 |
| 同目录 `PersistentGunMan.as` | 7–41、44–71、108–165 | player/cowboy 两种拓扑、token、ready、retire |
| `scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as` | 101–112、131–168 | 闭包、live、dispose 与过期 hook 保护 |
| `scripts/类定义/org/flashNight/arki/unit/Action/Huofeng/HuofengAction.as` / `HuofengNative.as` | 11–96 / 57–83 | 独立动态动作、owner 校验、depth0 后备定位、特殊跳跃 |
| `scripts/类定义/org/flashNight/arki/unit/UnitAI/Custom/FormerSheriffController.as` | 317–322、383–425、709–717、750–764 | NPC 特例状态 executor 与直接 Runtime.attach |
| `scripts/逻辑/单位函数/单位函数_fs_空中控制器.as` | 47–91、103–112、195–219、247–253、343–458、533–606 | 立即 tick、所有来源、优先级、落地、回调重入 |
| `scripts/逻辑/单位函数/单位函数_aka_升空函数.as` | 778–815 | 击飞 onUnload 无来源身份的清理 |
| `scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as` | 184–254、847–879、927–979、1602–1604 | #488 换装、跳跃身份、动画末帧、火凤拦截 |
| `scripts/类定义/org/flashNight/arki/unit/PlayerStatRefreshCoordinator.as` | 335–380 | world/body ticket 与 goto 后事务完成 |
| `scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/DressupInitializer.as` | 1323–1348、1464 起 | 裸模式回退与装备资源 teardown |
| `scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/DressupReferenceManager.as` | 261–305、392–442 | 部分匹配 prune、固定父级、token/entry 回收 |
| `scripts/类定义/org/flashNight/arki/unit/UnitComponent/Deinitializer/StaticDeinitializer.as` | 16–98 | 单向业务退役、Buff/dispatcher 次序与同路径保护 |
| `flashswf/arts/things0/LIBRARY/主角-男.xml` | 143–159、728–751、956–1037 | 容器帧、紧邻空手站立、击倒/倒地 placement 的 load/unload |
| `flashswf/arts/things0/LIBRARY/sprite/Symbol 144.xml` | 61–85 | 69 行注释与 81 行活代码的标签错字区别 |

生产最小闭包按 ADR 和条件表选择。研究清册本身不授权改以上文件。
无论选择哪条路线，实际 area/刀口/入队段数（#167）、#396 连携、#448/#488 属性事务、成功与拒绝技能、上下/左右手枪姿态及换弹、NPC 特例、死亡/过图/暂停都不能从回归中删掉。
