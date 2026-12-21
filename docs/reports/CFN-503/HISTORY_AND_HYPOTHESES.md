# CFN-503 历史合同与可证伪假设

本报告只描述研究冻结基线 `f568eaab27699bedbab6d2900ec5be61c3264739`，tree `8ee6707c589da01860282f8843ce1f5a7ff46956`。
本轮没有 CS6/FP20 新运行结果；历史已验收不替代本轮候选。`2855d097` 是反馈整理时的源码核对快照，不能认作玩家运行包。

## 1. 证据口径

| 等级 | 能支持什么 | 不能支持什么 |
|---|---|---|
| FIELD_REPORT | 玩家描述的现象、触发动作 | 实例父级、深度、持枪模式、运行身份、唯一根因 |
| HISTORICAL_NATIVE | 指定旧夹具/版本/运行中的真实反例和已验收合同 | 当前源码、不同 phase、不同 XFL 或新候选全部成立 |
| SOURCE | 当前调用、条件、数据写入与资源拓扑确实存在 | 原生名称优先级、回调时间、显示物是否已物理移除 |
| CLOUD_TOOL | 本轮工具、schema、离线验证的实际输出 | CS6 可编译、FP20 行为或玩家原事故已复现 |
| NATIVE_CURRENT | 绑定本轮源码/夹具/CS6/FP20/SWF 身份的原始 trace 与检查 | 正式入口、人类手感或没有覆盖的资产 |

严格拆开：业务撤权、删除请求、同名路径释放、物理移除、事件派发。一个 `_parent`、`_name`、引用相等或 registry 计数不足以证明全部五件事。
本轮各实验的缺结果默认不作否定证据；有限窗口未收到回调应记录窗口和 phase，不把观测窗口本身称为普遍语言定律。

## 2. 必须继承的历史合同

| 来源与原始验收 | 已有可靠结论 | 本单继承 / 限定 |
|---|---|---|
| [#167 正文](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/167)、[11-20 实战验收](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/167#issuecomment-7040264836) | 旧 `man` 未释放同名路径时，新 `man` 的首批 `area.getRect(world)` 曾失效；唯一退役名后，专项 46/46；六种起手后来取得两批各 15 段真实伤害 | 保留等价退役命名保护及真实 area 入队合同。30 段是预算，不保证任意位置敌人全部命中；不能仅凭名称引用测试替代伤害区域回归 |
| [#173 结项](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/173#issuecomment-7118898256) | 特殊位移按原范围完成；此前截图的两个停驻原体经定帧释放、原生反制、下一帧退场对照定位为测试夹具 | E06 必须区分测试停帧产生的 body、合法短暂重叠和真正持久孤儿。测试故障不能升级为生产事故复现 |
| [#176 第一批](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/176#issuecomment-7074270693)、[最终候选验收](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/176#issuecomment-7097751665) | 落地先提交旧来源再通知动画；新来源由后续物理步推进；同一 `man` 再登记必须能独立卸载。真实重入反例由 2/13 修至 13/13，后续交接 32/32 | 新动作取得下落责任后再撤旧来源；不停止/重启时间轮导致同帧额外积分。保留零/负显示坐标、二段跳、快落、受身和合法 jetpack 来源；不能仅凭状态字符串排除物理来源 |
| [#396 执行合同](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/396#issuecomment-7554328337)、[本地收尾](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/396#issuecomment-7568696475) | 独立普通 Object 执行凭据、同 BuffManager/实例身份清理；原生 494 项及七终结技 27 场景/292 项。小跳/闪现不计层、不引爆、不续时，且不清常态层数 | 沿现役 `ComboExecution` 交接；不能把无身份 `skillEnd` 重新变成权威。失败 attach、首帧采样、后摇接招及下一轮首层必须保留。火凤历史 28 项失败是已记录基线，不能删断言来归零 |
| [#448 裁决一](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/448#issuecomment-7665233677)、[裁决二](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/448#issuecomment-7668729746) | 换装/过图的 Buff 和 dispatcher 销毁重建是刻意的单向生命周期；旧实例可能持有事件/任务/属性基值，不能通用保活/快照恢复 | E07 只研究动作/显示与装备事务交接，不借机保存旧 Buff、复用旧 dispatcher 或在属性事务完成前插入属性变化 |
| [#107 主线与原生收尾](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/107#issuecomment-7869886043) | 主角及牛仔四枪态已合入，真实 CS6/AVM1 和 09 人验候选覆盖站走、双手、单持搓招、连续姿态及换弹；正式入口只重验启动身份/关闭 | 当前源中持久 token/ready/dispose 确实存在。旧弃用女模板、木偶/NPC/佣兵/战宠不在迁移范围；正式启动冒烟不能覆盖本单击倒/换装边界 |
| [#488 已合入验收](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/488#issuecomment-7861451442) | 成长时机分离、合法溢出 XP 保留及精确一次成长已原生验收；真实换图/换装仍清旧效果；默认即时升级保持清场 | HP/MP 绝对点数、XP/等级/SP 守恒、故障锁和 ready 后验不得让位给显示修复；不能回滚至会裁剪 XP 的旧 reader |
| [#487 现场](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/487)、[#497 一期交付](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/497#issuecomment-7860662428) | 2.71 试跑和内存描述是历史观察；#497 只是只读预研，五 suite 尚未形成逐一绑定当前输入的 SWF/FP20 trace oracle | #503 交付可复用 FP20 差分材料，不能以 swf2es 模拟代签；不启动二期、不加入正式依赖、不改变 #124 资格 |
| [#501 云端交付](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/501#issuecomment-7867349701) | #502 是另一独立云端候选；目标是将 FP20 依赖收口成可整体删除边界，且不引入未来通用框架 | 本单不混入未合并候选、不改 Host；生命周期治理即使迁移推迟也须有独立净收益 |

## 3. AVM1 已知事实与待扩展边界

[反幻觉规范](../../../agentsDoc/as2-anti-hallucination.md)记录 2026-09-11 U3 真 CS6 回归：旧 MovieClip 被删除、同路径重建之后，旧引用可重定向到新 MovieClip，`oldWorld === newWorld` 仍可能为真。
因此“MC 引用不等于跨卸载实例身份”有历史原生依据。E02 的任务是复核本单 `unit.man`、改名、slot/depth 和迟到回调的具体组合，不能从该先验直接推出每种动态槽位寻址均安全。

[加载时序 §2.6](../../../agentsDoc/as2-load-timing.md#264-综合判定)的 T10–T21 分开证明：

- T10：指定显式删除夹具中 `localToGlobal` 立即退化；这不证明所有对象字段同步失效。
- T17：enterFrame handler A 删除后、handler B 执行时，旧 onUnload 尚未派发；该 phase 末批量派发。
- T19/T21：timeline goto 返回后旧 placed object 在相位门前仍可读；IDE 与 class 的卸载回调随后派发。
- T18/T20：setInterval 删除/切帧后，在后续 timer 和多帧观察窗口均未收到回调；该原生反例足以否决“必要业务清理总可等待 onUnload”。
- 以上均不直接证明“负深度永远优先于 depth 0”“所有旧静态 man 改名都不影响后续 placement”或“#503 必然是同 unit 孤儿”。

测试应使用既有 class/IDE load 探针；`attachMovie` 后赋 instance `onLoad` 并不等价于已验证 load 入口。
不得用普通 Object mock 的同步 `gotoAndStop`/卸载模型覆盖上述原生事实。

## 4. 当前源码独立复核

以下是可审计的风险链，不是本轮原生复现结论。

| 当前位置 | 可证事实 | 仍须实验回答 |
|---|---|---|
| [StateTransitionPlan](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransitionPlan.as) `snapshot`；[StateTransition](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransition.as) `apply` | 动态识别读 `self.man.__isDynamicMan`；改名条件为 `removeDynamicMan` 或进入新 persistentGun；普通静态→技能不自动进该条件 | E01/E03：实际静态/动态同名查找与原 placement 的变化；风险是否能造成漏删 |
| [ContainerAttachAction](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/ContainerAttachAction.as) | 统一 `attachMovie(unit, linkage, "man", 0, initObj)`；#396 在 attach 前后维护执行凭据；scratch 身份字段在 finally 清理 | E02/E08：原生重入、拒绝/缺 linkage、回执与业务提交边界 |
| [RoutingLifecycle](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/RoutingLifecycle.as) `handleFloat` | 新 skillFloat 先接管；显式关闭 oldNatural/oldJump；读取 knockback 用于 rising，但不在这里关闭它 | E05：这是否为合法并存，还是已过期的落地控制权；成功接管与拒绝不能共用清理策略 |
| [空中控制器](../../../scripts/逻辑/单位函数/单位函数_fs_空中控制器.as) `_tick` | fastFall 优先于 knockback；kb 分支只在非硬直时积分，落地先删旧 kb 再调用动画/状态；没有与 jumpFloat 相同的 state 筛选 | E05：先后 tick、同帧新击倒、硬直及新来源交接。缺少 state 判断不等于应该加入 `state != 击倒` 删除 |
| [升空函数](../../../scripts/逻辑/单位函数/单位函数_aka_升空函数.as) `启动被击飞浮空` | onUnload 捕获 unitRef，却没有捕获独立 knockback source；无条件改浮空/无敌并关闭当时单位的击飞源 | E05：晚旧卸载是否能清新来源/保护；修复要校验 source 身份，不能只提前 close |
| [RoutingLifecycle](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/RoutingLifecycle.as) `bindEndCleanup`；[RoutingIntent](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/RoutingIntent.as) | ComboExecution 清理已绑定普通 Object，但后续无敌/状态/加成/skillEnd 仍是单位级写；suppress 覆盖整条 onUnload | E04/E08：哪些是旧实例自有资源、哪些是仍需同步兑现的业务；不能把整条 suppress 直接删掉 |
| [RoutingLifecycle](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/RoutingLifecycle.as) `completeAnimation`；[JumpDeriveAction](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/JumpDeriveAction.as) | 状态切换后仍调用传入 man 的 remove | E02/E03：退役改名已否定部分重定向风险；先分类冗余、必要 legacy 删除与危险重复删除，不机械删所有调用 |
| [DressupInitializer](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/DressupInitializer.as) `validateAttackMode`；[刷新人物装扮](../../../scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as) | 卸枪可写空手状态/模式；safeFrame 优先旧 `__stateGotoLabel`；只有普通兵器动作已有显式不兼容出口 | E07：四枪态卸枪、同槽换枪、双枪降级和仅换衣分别是否失活；不从单一分支推断所有换装必坏 |
| [PersistentGunMan](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/PersistentGunMan.as)、[PersistentGunRig](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as) | token 与模式/装备 exact refs/当前 man 校验；`live()==false` 时 tick 返回；retire/dispose 已有独立身份保护 | E07：逻辑停摆是否留下物理 body，是否在随后状态转换恢复；必须记录停止与最终可见残留的不同结果 |
| [DressupReferenceManager](../../../scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/DressupReferenceManager.as) | 注册表按活动分支与 token 摘除；该操作本身不承诺移除所有旧 MovieClip | E06/E07：显示失活、装扮孤儿、分支重建和真正物理泄漏分别记录 |

## 5. 异构探索的独立反证清单

| 假设 | 当前级别 | 最小证伪 / 分流条件 | 实验 |
|---|---|---|---|
| H01：#503 是同 unit 下孤儿 man | FIELD_REPORT + SOURCE 推断 | 残留固定世界位置且不随单位移动；父级为世界/FX/另一个单位；或只是夹具停帧体 | E06 + 玩家最少回访 |
| H02：负深度静态 man 总遮蔽 depth 0 动态 man | 未验证的强 AVM1 推断 | 任一必要 phase/placement 对照由 name 正确得到动态实例；不同名对照也复现残留则同名不是充分原因 | E01、E03 |
| H03：任一 MC ref / parent / name 足以精确删除旧实例 | 已有历史反例，不能采纳 | E02 复核改名→删→同名重建下旧 ref、slot 与普通 Object identity 的差异 | E02 |
| H04：过期 knockback 抢占成功小跳；旧卸载可清后继 | SOURCE 高价值风险，未 native-current 复现 | 成功接管后旧 source 无控制权且所有先后序都不越权；或所谓失败由硬直/合法新击倒解释 | E05 |
| H05：卸枪/换枪造成持久容器逻辑失活且不物理退出 | SOURCE 高价值风险，未 native-current 复现 | 每种换装在当前事务后正常退役/重建、无孤儿、射击/换弹 ready 恢复，且资源后验一致 | E07 |
| H06：抑制卸载/后跳帧 remove 全是冗余补丁 | 不能采纳 | 删除任一必要实例资源释放或 legacy 退出即失败；旧状态写也不可转成当前动作写 | E02、E04、E08 |
| H07：容器帧缺 stop / 空手战立错字是原事故根因 | SOURCE 候选，因果未证 | 真实入口未执行到对应播放/错字分支；强制负控可触发但原路径不能触发 | E03、E06 |
| H08：#107 是问题唯一来源 | 历史关联不足 | 拳刀/战技/legacy 正控复现；持枪缺口独立成立但与击倒小跳路径无因果 | E06、E07 |
| H09：Node/mock 与当前 FP20 完全等价 | 已有历史反例，不能采纳 | 延迟 unload、同路径重定向、load phase 与 mock 不一致即记录差异；mock 只测策略与工具 | E01–E04 |

Gemini 的“三个引用任一命中就删”、全量静态改名、单纯 `state != 击倒` 删除、补 stop/错字即可闭环，均不作为施工前提。
ChatGPT 前置线索里的后跳帧删除和 suppress 也仅是审计对象；存在并不等于错误。
当前最值得保留的两个独立实验分支是 E05 空中来源交接和 E07 装备事务后的动作交接，即便 E06 未复现也可分别裁决，不能反向声称已经修复 #503。

## 6. 现场归类与最少回访

只需在自然反馈机会确认：残留随角色移动还是停在世界原地；触发时主手模式/持枪情况；若现成材料可用，再收录像、关卡及包身份。
不用等待现场补件才能执行本单工具建设，也不要求玩家反复试错。

- 同 unit 静/动 body 重复：调查路由/slot/退役；以 phase 后持续存在及多信号物理观测判定。
- 独立世界 body：转具体创建者/尸体/其他单位/FX，不勉强统一到容器漏删。
- 仅逻辑失活：调查 rig/token/ready 交接，单列是否仍可见、是否后来正常回收。
- 装扮孤儿：调查 registry owner，但不能用重新注册把物理泄漏掩盖掉。
- 合法短暂重叠或测试体：保留原生时序，不为追求瞬时 body=1 改掉合法同帧切招。
