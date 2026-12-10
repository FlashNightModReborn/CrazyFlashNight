# R4：隔离暖机参考样板及逐发动态周期验收

冻结基线：`4ff9a888bc7e861e2417440c0b3d43a4e13ebe4d`。
样板位于测试命名空间 `org.flashNight.arki.unit.Action.Shoot.tests`，没有安装到任何正式武器，也没有修改 XM214 或 M134 配置。

## 1. 样板的明确合同

`FireCadenceWarmupProvider` 是一个装备生命周期自有对象，绑定既有 ShootCore 通道的普通对象身份、武器实例和槽位。
它不登记任何计时器，不持有独立时钟，不写持久物品/武器模板/人物基础射速。静态武器不安装该对象，原静态路径不承担这些求值调用。

样板将热量表达为 `0..60` 的有界整数，周期公式为：

```text
nextPeriodMs = currentBaseMs * 60 / (60 + candidateHeat)
```

当 `currentBaseMs=200 ms` 时，理论射速从300RPM变化到600RPM。该曲线是验收样板数值，不是未来正式武器的冻结平衡数值。

| 模式/事件 | 样板规则 |
|---|---|
| 冷态首发 | 现有准入和弹药允许时立即射击；首个安排周期仍为200ms，没有强制预热延迟 |
| `time` 模式 | 在装备合法活动段中每个有效 `gameFrame` 增加1点；到60点封顶；只在成功发射对应的逐发提交点生效 |
| `shots` 模式 | 首发建立冷态，之后每个成功提交增加12点，5个后续成功提交升满 |
| 停火 | 装备层调用一次 `stopAt(currentGameFrame)` 截断活动段；不增加事件或轮询 |
| 停火衰减 | `now - stoppedAt` 每个有效游戏帧减1点，下一次求值时惰性计算；重复stop不会推迟衰减起点 |
| 暂停 | 现役 `gameFrame` 不前进，暖机和衰减都不前进；raw帧或墙钟经过没有追赶作用 |
| 再次成功射击 | 继承剩余热量；按成功提交更新锚点并恢复活动段 |
| 同装备形态/base刷新 | 下一次成功求值读取新的base，保留该装备热量；不重调已经安排的周期 |
| 换装备/通道/生命周期 | 旧provider身份失效；新provider从冷态开始，但不能清空旧通道尚有效的正冷却 |

时间模式的“60帧升满”指活动时间达到60帧后，第一个成功提交点使用满热值，不要求第60帧增加额外射击或重调旧周期。
暖机只改变下一周期的值，射击相位与完整提交上限仍由 ShootCore / FireCadenceState 决定。

## 2. 接口与组合顺序

```actionscript
var lane:Object = ShootCore.getCadence(unit, ShootCore.primaryParams);
var provider:Object = new FireCadenceWarmupProvider(lane, unit.长枪, "长枪", "time");
ShootCore.setIntervalProvider(unit, ShootCore.primaryParams, unit.长枪, provider);

// 装备自身的松键、换弹、动作准入撤销等事件：
provider.stopAt(EnhancedCooldownWheel.nowGameFrame());

// 该装备的生命周期退休；通道正冷却仍由 ShootCore 保留：
provider.retire();
ShootCore.clearIntervalProvider(unit, ShootCore.primaryParams, provider);
```

这段是未来装备层的最小接线示例。当前样板只在测试中安装，不通过遍历所有单位自动猜测停火。
装备负责在其合法活动状态结束时调用 `stopAt`；无此生命周期接线不能宣称一件正式武器已经完成暖机迁移。

安装与清除provider限定在射击提交栈外。`setIntervalProvider` 在通道busy时返回false，`clearIntervalProvider` 在busy时不改变状态，
防止 `processShot` 中替换对象把原候选的成功通知交给新provider。`committed` 执行时busy已经释放，可合法安装下一provider；
新provider下一次成功提交的count从1开始，不重调已经结算的当前周期。

`evaluate(core, weaponType, baseMs, gameFrame, nextSuccessfulCount)` 是纯求值：所有候选都只使用局部变量，不缓存可污染后续射击的候选字段。
`committed(core, weaponType, gameFrame, count, intervalMs)` 只在真实发射成功后物化热量、成功计数和锚点。重复count不能再次推进。
失败调用不物化热量或成功数；失败后装备stop事件截断活动段。时间模式仍按合法活动时间解释热量，计数模式只接受成功次数。

组合顺序为：**现有装备/配件基础周期 → 装备动态暖机函数 → 枪械师点按/持续修正 → 同一个定点相位候选**。
样板不修改传入base，也不把枪械师修正反写到装备。`lastIntervalMs` 仅记录成功通知收到的最终周期供隔离验收。

同拍 `committed` 回调内部stop/cleanup需要停止整个外层射击栈。已用真实源方法反证并修复：
停止后没有重新注册续射或后摇任务，已发出的那一发仍结算其正冷却。

## 3. 云端执行结果

```bash
node tools/fire-cadence/warmup-tests.js --json docs/research/fire-cadence-pro-r0r6/warmup-results.json
```

结果：**11组、345个断言通过**。runner直接加载实际 AS2 provider，并调用当前实际 ShootCore、WeaponFireCore、FireCadenceState 和时间轮方法体；
显示对象、弹体出口与事件投递由隔离协作者提供。这不是 AVM1 模拟器，也不是 CS6 编译结果。

覆盖：

- 两种暖机方式、300到600RPM、首发立即和未射击装备不自行变热。
- 对动态周期的独立累计 BigInt 定点期限校验，以及真实成功次数与弹药一一对应。
- 纯evaluate反复求值、失败后不提交热量/count/新deadline，不形成补射债务。
- 暂停期间不衰减、恢复30有效帧后继承半热、重复stop不能延后衰减。
- 换弹打断保留旧正预算，同时按装备合同衰减。
- 运行中base/形态变化、新武器实例、错误手别、旧lane身份、旧clock epoch、退休provider。
- 枪械师修正位于暖机之后；共享武器属性和人物基础射速保持不变。
- provider.committed内cleanup的真实竞争路径：成功一发、期限保留、立刻零活动任务，后续没有泄漏的第二发。

## 4. 原生执行入口

```powershell
chcp.com 65001
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-fire-cadence-warmup-tests.ps1
```

该脚本复用现有 focused TestLoader 的备份、mutex、scratch恢复和新鲜trace/编译约束。
`FireCadenceWarmupTest` 使用实际 MovieClip、生产ShootCore/WeaponFireCore、生产弹药提交事件和时间轮，弹体出口隔离。
它覆盖两种暖机的累计周期、暂停/换弹/失败、形态/base变化、实际同路径MovieClip重建，以及committed内停止的竞争路径。

**云端已完成源码、BOM、去类型源方法语法检查；没有执行 CS6 编译和 AVM1 suite。**
本地需要确认原生方法解析、事件顺序、真正MovieClip同路径重绑定，以及正式运行环境下的性能。

另已在既有 `LongGunSubWeaponCoreTest` 增加输入早于/晚于游戏时间轮回调的原生竞争用例：
同一虚拟副武器对象在120帧输入中不得被重复创建；75ms主枪精确54发、80ms副武器精确51发，
每通道每帧至多一次提交，副武器最后一发保留 `manualDue=base+123`，弹药镜像分别精确54/51。
该原生用例已准备，仍未在CS6执行。

## 5. 成本与限制

每个安装的测试装备分配一个provider对象；其周期求值与提交只进行有限整数加减、范围检查和最终倍率除法，
没有每发对象/数组/闭包分配。停止只记录一个游戏帧锚点，闲置期间无任务、无扫描。

当前样板保留清晰的绑定验证和辅助方法调用，便于原生验收与装备层参考。
不能把Node耗时/内存推断为AVM1性能，也没有据此声称该样板已经是正式加特林装备的最终热路径实现。
正式装备的升温/衰减曲线、允许活动的状态与形态热量继承策略仍由装备层定义；本期只证明通用接口能够合法表达这些行为。
