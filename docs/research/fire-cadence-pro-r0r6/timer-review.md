# 通道事务与计时器对抗审阅记录

冻结基线：`4ff9a888bc7e861e2417440c0b3d43a4e13ebe4d`。以下是候选施工过程中的反例，不能误读为冻结基线本来就存在全部问题。
证据来自实际 AS2 方法体在 Node 中执行，未声明 CS6 编译或 AVM1 实机通过。

## 已识别并修复的候选问题

| 问题 | 最小反例与修复前结果 | 候选处理与当前验证 |
|---|---|---|
| direct emitter 绕过正冷却 | 标准 150 ms 射击在 gameFrame 0 成功；frame 1 直接调用 `WeaponFireCore.executeShot` 再次成功，得到 `[0,1]` | `claimDirectCadence` 检查同一通道 `manualDue`；`source-shoot-cadence` 对应回归通过 |
| `processShot` 内 cleanup 取消候选，已射出弹体未结算 | 回调调用 `ShootCore.cleanup(u,true)` 后物理射击 1 次，但 `lastFrame=-1/due=0/count=0` | 正在提交的候选保留，cleanup 请求终止续射，成功提交仍结算期限 |
| cleanup 后同帧重入提交两发 | `processShot` 中 cleanup 后立即 `开始射击()`；修复前物理发射与弹药各 2 次 | 保留 in-flight busy，并由 `stopAfterCommit` 阻止外层重新建立已停止续射；对应回归通过 |
| 动态成功计数跨武器继承 | 同一通道换装备后使用旧成功 count，按成功次数暖机的新武器可能直接变热 | 候选 count 按装备身份定义，只有成功提交时持久推进；对应回归通过 |
| 全局 `_lastShotTimes` 持有已结束单位 | 旧任务锁改为无限期 lane 引用后，停止连射和移除 MovieClip 不再有旧定时解锁回调清表 | 移除所有生产写入；静态空表仅保留旧引用编译兼容；回归验证完成若干射击后 map 仍为空 |
| reset 后标签 ID 误杀新任务 | 旧 label=1；reset 把 ID 重用为1；新 game task=1；旧标签再次更新执行 removeTask(1)，新任务未触发，实际0、预期1 | `removeTask` / `deactivateAll` 清除仍属于当前节点的标签；同标签回调替换仍受身份保护；timer专用反证通过 |

已执行的射击回归命令：

```bash
node tools/fire-cadence/shoot-tests.js
```

最初审阅复跑为19/19个场景、275个断言；关闭停止回调与作者整数帧反例后为26/26、377断言；最终生产冻结前复跑为 **31/31个场景、419个断言通过**。这些是实际源方法执行结果，原生结果另列。

计时器回归命令及机器可读结果：

```bash
node tools/fire-cadence/timer-tests.js --json docs/research/fire-cadence-pro-r0r6/timer-results.json
```

结果为16组、4,381,267个断言通过；大部分断言来自大规模数值枚举，不等于数百万独立业务场景。

## 追加反例及当前关闭证据

### provider.committed 中停止后外层复活

实际源方法反例：

```javascript
const {env}=require('./tools/fire-cadence/shoot-tests');
const e=env(),f=e.fixture({interval:150});
e.c.ShootCore.setIntervalProvider(f.u,e.c.ShootCore.primaryParams,f.u.长枪,{
  evaluate:(u,s,b)=>b,
  committed(){e.c.ShootCore.cleanup(f.u,true);}
});
f.start();
e.tick(20);
// 发现时实际 shots=[0,5]，应只有 [0]。
```

原因是 `finishCadence` 在调用设备 `committed` 回调前已经释放 busy；cleanup 没有设置 `stopAfterCommit`，
外层正常结束逻辑重新设置 shooting 并登记第一次续射任务。

**当前已修**：cleanup对整个外层提交栈保留停止意图；不论busy是否已释放均设置stopAfterCommit，
外层成功结束逻辑不会再注册续射或后摇，已成功提交的期限保持。实际通过的生产源码用例为：
`provider committed cleanup cannot resurrect the just-stopped chain`。
独立暖机source suite还通过`committed stop cannot be resurrected by the outer firing stack`，
直接验证装备provider对象的committed、即时零活动任务、后续120帧没有第二发。

### 作者整数帧先转毫秒再定点，离散轮询发生错拍

消费者审计发现 `FormerSheriffController` 以8个动作帧作为作者周期，写入 `8*1000/30` 毫秒戳。
binary64 值为 `266.6666666666667`，再乘30000后为 `8000000.000000001`，按已定义定点合同产生8000001单位、首次计划9帧。
若该未迁移动作生产者仍只在0、8、16帧调用，新加的最小冷却门禁会拒绝frame 8，形成16帧实际周期。

**当前已修**：未迁移direct作者路径和独立半自动点按保留旧转换`Math.ceil(ms/(1000/30)) || 1`；
不使用epsilon吸附，不迁移这些路径的相位，也不允许绕开同一通道既有正冷却。
持续自动射击的定点转换保持不变。实际通过的生产源码用例为：

- `authored direct frame periods retain legacy exact frames without bypassing channel budget`：1/2/4/8作者帧、同帧重复拒绝。
- `independent manual exact-frame periods retain their old minimum conversion`：独立点按保持原有整帧边界与计划戳。
- `direct emitter cannot escape a standard channel positive cooldown`：仍共享标准通道正预算。

额外保留了旧正延迟下界，避免极小正数除法下溢为0后覆盖合法的1帧饱和候选。

### 单持手枪2的实际通道与直射门禁

冻结基线和候选的 `ShootInitCore._bindCoreFunctions` 都把单武器 `开始射击` 绑定到 `primaryParams`；
`initPistol2` 使用 `weaponType="手枪2", isDualGun=false`。只有双枪 `_createHandShootFunction` 的手枪2使用 `secondaryParams`。
候选直射若仅按槽名选副通道，会产生实际反例：单持手枪2在frame 0标准成功、primary.manualDue=5，frame 1直射却从副通道成功。
**当前已修**：`claimDirectCadence` 仅在 `攻击模式=="双枪"` 时将手枪2映射为secondary，其余单持路径服从primary。
通过用例：`single pistol2 direct emission shares its actual primary channel budget`。

双枪副手切至单持手枪2属于**实际通道重新分配**。冻结基线 `armRateLimit` 的键是 `core._name+"_"+taskName`，
攻击模式切换函数没有把副通道期限搬到主通道，旧 `cleanupLane(...,false)` 还会删除旧锁。
本期保留正预算的证明范围是同一逻辑通道；没有新增跨通道的武器全局冷却池，也不能把这次直射映射修复描述为已解决跨通道继承。
真实模式动画和输入切换能否形成可用套利仍须原生动作链证据；本次未发现相对于冻结基线新引入的跨通道继承回归。

### 外部兼容API不得改写正在提交的候选

`processShot` 内调用 `armRateLimit(core,taskName,1000)` 的实际反例中，原150ms发射候选被prepare/discard覆盖，
造成已成功一发但 `due=0, planned=0`。另一个实际反例在原provider.evaluate后、processShot内安装新provider：
安装返回true，随后原provider收到0次committed、新provider收到1次，成功通知被发给从未求值的对象。

**当前已修**：`armRateLimit`、`setIntervalProvider`、`clearIntervalProvider` 都限定在提交栈外变更；busy期间拒绝操作。
`setIntervalProvider` 返回false，两个Void兼容API保持状态不变。没有新增候选provider影子字段。
`committed` 在busy释放后调用，因此其内合法替换provider仍然允许，下一次成功提交从新provider的count 1开始；已经安排的周期不重调。
通过用例：

- `external armRateLimit is stack-external and cannot corrupt an in-flight candidate`。
- `provider replacement/removal is rejected in-flight and allowed after committed`。

### 原生提交探针必须证明完整采集

旧探针按槽名猜通道，单持手枪2会记录0行；旧checker只对已出现的行检查相邻周期，11发实验删至最后1行仍可通过。
**当前已修**：探针按真实 `updateBullet` 的stateName映射通道，安装时显式声明channels，逐通道发出BEGIN；detach逐通道发出END。
checker验证初始count、逐次count、结束count/lastFrame/due，并拒绝完整通道丢失、首尾截断及声明continuous却提前停止。

```actionscript
var probe:Object = _root.attachFireCadenceProbe(unit, "case-id", "continuous", ["keepshooting"]);
// 完成所声明的连续实验；在最后一个完整游戏tick之后封口。
probe.detach();
```

`node tools/fire-cadence/native-probe-test.js` 实际通过 **93个断言**，包含成功/失败提交、两手、单持手枪2、epoch变化、缺首/中/尾/整通道及缺BEGIN/END负例。
它仍是AS2源方法与采集器的云端验证，不是原生采集回执；完整SWF身份、加载manifest与AVM1事件顺序由本地验收提供。

## 冻结基线已存在的事务边界

`WeaponFireCore` 固定 CF6 演员路径在 `processShot` 后调用 `cf6FixedFinalizeShot`；后者可返回 false。
在一般生产事件中 `processShot` 已包含弹药消费，因此“所有返回 false 都零成本”需要 CF6 自身事务证据，不能单凭本次 cadence discard 宣称。
该排序在冻结基线已有；本期不应为此扩成通用弹药/伤害系统重构。它必须在特殊生产者清单和原生隔离验收中明确标记。

## 原生资产边界

`ShootReloadCadenceTest`、`GunslingerDualCadenceTest`、`DualGunReloadTimelineTest`、`ShootReloadTimelineTest`、
`LongGunSubWeaponCoreTest` 已适配现役 gameFrame 驱动和同一通道期限检查；真实 MovieClip 同路径重建断言保留。
源方法类型擦除后的语法解析、UTF-8 BOM、diff whitespace 检查通过。所有 AS2 suite 均未在云端 CS6 编译/执行。

追加原生资产：

- `LongGunSubWeaponCoreTest` 对输入发生在gameFrame推进后、轮回调前以及轮回调后的两种顺序，验证120帧54/51发、虚拟物品身份不变、同帧一次及精确弹药镜像。
- `GunslingerDualCadenceTest` 两手分别删除真实MovieClip再同路径创建，保留原时钟和轮，手动调用旧release poll并传旧lane owner；验证只退休旧poll，新期限/任务不变，且新poll随后仍能真正处理release。
- `FireCadenceWarmupTest` 使用正式射击链与实际MovieClip，新增provider.committed停止、暖机/衰减、失败与替换生命周期验证；独立focused runner见`warmup.md`。

`LongGunSubWeaponCoreTest` 原生硬门由冻结基线514变为 **974/974**，两个现役runner同时更新，未放宽匹配：
`run-shoot-reload-timeline-tests.ps1`、`run-player-manual-input-tests.ps1`。
确定性推导是 `514 + 2*(1+120+1+54+51+1+1+1) = 974`：每种竞争顺序有首发1、身份120、总数1、主枪54、
副武器51、期限1、同拍重入1、弹药1。原既有断言没有删除；974是源码结构与已执行集成轨迹的推导值，**尚未CS6实际计数验收**。
首次原生若不满足该门，应保留失败trace并定位具体断言或编译问题，不能改成任意非零通过数来绕过。
