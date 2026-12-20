# CFN-107 — 共用姿态内核、Cowboy 先导与证据边界

冻结基线：`68bc44be588dd42e735ce3a078ad14bdcc0d2a24`，tree `14770cb701f75f30a3c1947734074a62505448e6`。本页对应源候选；CS6、FP20 与实机观感尚未签收。

## 1. 裁决与真实共性

采用窄数学内核、逻辑分轨和现有平铺部件。Cowboy 扩充原 `CowboyLongGunRig`，沿用身体/上身状态机、正式 pose 表和换弹提交帧；四枪态样板由同一 `PersistentGunRig` 使用生成 profile。没有第二套 Cowboy 控制器、递归骨架树、`man2` 或新的射击/输入权威。

| 证据源 | 实际复用 | 明确排除 |
| --- | --- | --- |
| [`SteelG36.as`](../../../tools/t600-assets/SteelG36.as) 的 `steelReady/steelAdvance/steelPose` | man 空间绑定矩阵、当前装扮枪口/枪轴、偏置补偿、换弹回交作者轨道 | 固定肩腕坐标、型号 muzzle 修正、同 Z 门、耗弹差后坐、`固定枪口方向=true` |
| [`DualAim.as`](../../../tools/t600-assets/DualAim.as) 的 `dualElbow/dualLink/dualPoseLane` | 两圆交解析 IK、绑定矩阵增量、按槽独立通道、每发重采 | 单位编号/机械体型构图、固定骨长、模型专属肩/腕锚点、逐次 `new Matrix` |
| [`T600Aim.as`](../../../tools/t600-assets/T600Aim.as) | 瞄准与身体表现分离、活动 tick 的节律 | 将 T600/T700 俯仰速度/动作寿命直接套在人类模板上 |
| [`g36_aim.py`](../../../tools/t600-assets/g36_aim.py) 的空 `reloadGuide` | 脚本矩阵可能跨 `gotoAndStop` 保有控制权，作者基线须来自未写入的原生轨 | 假设跳帧必然将已被写过的 MC 恢复为作者矩阵 |
| [`CowboyLongGunPoseData.as`](../../../flashswf/arts/new/cowboy_utils/CowboyLongGunPoseData.as) | 正式 idle、reload、run 数据及 EDAPT 肩点 | 将一张 idle 帧声称可替代换弹、奔跑、蹲跳等作者动作 |

生成调用链也已核对：`g36_aim.py.install()` 将 Elder 支撑算法、`T600Aim.as`、`SteelG36.as` 组装入瞄准动作；`dual_aim.py` 组装 `T600Aim.as` 和 `DualAim.as`。当前 `things1/LIBRARY/终结者T700/长枪瞄准.xml` 和 `双持瞄准.xml` 的脚本分别完整包含上述 SteelG36 / DualAim 正文，证据不是一个脱离生产的代码样例。T600 独立库由 `tools/t600-assets/build.py` 派生，见其 [维护说明](../../../tools/t600-assets/README.md)。本单没有改这些敌人库或声称重新发布了它们。

## 2. 数学与坐标合同

实现为 [`GunPoseMath.as`](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunPoseMath.as)。全部位置都在同一 `man` 局部空间；屏幕顺时针为正角。弧度仅用于内部矩阵/两骨角度，外部姿态意图使用度。

| 方法 | 输入/结果 | 失败语义 |
| --- | --- | --- |
| `solveTwoBone(out,sx,sy,wx,wy,upper,lower,bend)` | 肩、目标腕、两骨长、肘弯分支；写 elbow/wrist 与 upper/lowerAngle | 非有限/数值溢出拒绝。零距离/越界给有限夹取解，并明确 `reachable=false` |
| `fitSharedGrip(out,a,b)` | 两手各自的肩/腕/骨长；只求一份 `dx,dy` | 最多 16 次交替投影，最终核验两臂可达；失败整姿态回退，不分别截断两只手 |
| `writeDelta(out,bind,origin,target,angle)` | 从不可变绑定矩阵重建旋转与平移 | 检查运算结果有限，失败不半写 output；保留原负行列式/镜像 |
| `aimAngle(out,pivot,target,boreOffset,bindBoreAngle,min,max)` | 枪轴相对 pivot 的法向偏置；`out.angle` 为相对 bind 轴旋转度数 | 零距/切点以内拒绝；越射界返回 `limited=true`，不冒充可达枪线 |

枪轴角不是 `atan2(target-pivot)` 的裸结果，而是减去 `asin(boreOffset/range)` 和绑定轴角。每次从当前 `装扮.枪口位置` 与装扮局部前方点采样，经 outer gun 逆变换消掉当前程序角，再应用绑定矩阵。这样可以保留武器内部机械位移和装扮负缩放；没有硬编码一把武器的枪口。

单把长枪的两握点使用同一刚体变换。Cowboy 在绑定时记录支撑手相对枪的固定位置，身体呼吸/行走引起肩点变化时重新解两臂；必要时两手和枪整体平移，`reachShiftX/Y` 可观测。这个可达修正会改变可见枪线，因此不承诺任意极角都与原跨 Z 弹道完全重合。

## 3. 意图、回执与写入权

`man.prepareStandardShotPose(label)` 保留原键上/中/下 `-30/0/+30`。有效目镜会话通过 `TacticalAimController.sampleAngle()` 提供连续角。每次预射可重采；只有活动 tick 推进身体、步态和弹簧，同帧多发不会重复积分。

`man.__gunPoseToken` 是普通对象身份，不能用会随同路径重建重绑定的 MovieClip 引用代替。`man.commitGunPoseShot(slot,item,token,createdCount)` 仅接受当前 man、当前装备槽/item、当前 token、当前规范装扮及 placement identity、可射击姿态的真实发射提交。`createdCount` 是发射证据；一笔散弹多弹体事务只加一次人体冲量。免费弹仍能加冲量，失败、旧 token、旧 item、旧皮肤 placement、暂停与换弹不能加。

[`GunRecoilState.as`](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunRecoilState.as) 只拥有每槽视觉 back/pitch 与阻尼速度，不读弹药、伤害、随机数或节拍。双枪使用两个独立实例；同 tick 多笔事务累加并限幅。根发射链的实际创建结果负责调用该接口，`processShot` 预处理事件不当成已生成回执。人体后坐没有回写 `fixedRotation`、`固定枪口方向` 或 Z 参数。

### Cowboy 的 ready 区分

| 状态 | `probe.ready` | `basis.valid` | 行为 |
| --- | --- | --- | --- |
| 当前部件、规范装扮/枪口及两手解有效 | true | true | 程序姿态；允许连续瞄准与提交后坐 |
| 真实枪口有效，但共享握点解不可达 | true | false | 原作者姿态/三档回退；保留合法键盘开火，关闭连续投影和程序后坐，避免叠加作者后坐 |
| 初始旧资产缺作者 guide，身体/头尚未由本控制器写入 | true（枪口有效且非换弹/跑姿） | false | 原作者三档；身体/头保持作者写权，禁用程序跟随/后坐 |
| 已写入身体/头后 guide 缺失或非法 | false | false | 停止姿态写入，禁止把先前程序矩阵读回成作者基线；有效 guide 恢复后重新采样 |
| 装扮未就绪、皮肤身份失效、缺枪口/部件/身体 | false | false | 关闭首发门，等待现有合法装配恢复 |
| 换弹或奔跑控制轨道占有姿态 | false | false | 作者轨道所有权；不跨轨道写入/提交 |

换弹仍由原 `reloadStart=12`、`reloadCommit=33`、`reloadEnd=37` pose 索引及现役 ReloadManager 负责。Cowboy 的 run 数据 `38..57` 和身体时间轴站/走/跑/蹲跳分支保留。测试覆盖正常提交一次、结束一次、提交前取消与重复 tick，未将模拟回调等同实机音效/库存验收。

### 身体/头作者轨的确定性来源

`长枪动作模板.xml` 新增 `__cowboyBodyAuthor`、`__cowboyHeadAuthor` 两个空 MovieClip placement，共享 `主角模板牛仔/动作/CFN107-姿态基准` 空元件。两轨分别逐 key 复制现役身体/头的 38 个原生关键帧，覆盖 130 帧，保留矩阵、注册点、motion tween 和 acceleration；不重新采样补间，不复制图形、脚本、EDAPT `persistentData` 或纸娃娃引用。

[`build_long_gun_author_guides.py`](../../../flashswf/arts/new/cowboy_utils/build_long_gun_author_guides.py) 是现役 `build_long_gun_pose_table.ps1` 的源生成尾步骤。它只更新主动作 XFL 的受管片段、DOMDocument 的 Include、一个空元件及旁侧 manifest；受管片段以外原字节不变，正式 pose 表不变。独立 `--check --self-test` 检查 76 个 key 的属性/矩阵精确复制、四类漂移反例及再次生成字节一致性，标准 XFL audit 通过。guide 是普通导出轨，不能改成不进入 SWF 的编辑器 guide layer。

运行时只读这些 guide，从不赋值其矩阵。即使身体/头的脚本变换跨跳帧粘滞，也不会积累进新作者基线；源端口专门模拟这种粘滞并污染被驱动矩阵验证。真实 CS6 是否保留空 placement、原生补间读回与实际 body/head 视觉仍需 G01/G05 实机验收，云端结果不能代签。

## 4. Profile 标定与扩展成本

Cowboy 的默认 kick 来自正式 pose 表：idle 索引 1 的 gun `[27.5,7.73,0.16°]`，射击索引 6 为 `[25,7.73,-3.58°]`，故初始幅度 `back=2.5`、`pitch=-3.74°`。索引 7..11 为原恢复曲线。候选沿用初始幅度，改用每 tick 弹簧恢复；**恢复手感尚待原生对照，不能称为像素/时序完全等价**。

| Profile | 参数/来源 | 边界 |
| --- | --- | --- |
| Cowboy 默认 | `min/max=-55/+55`，`torsoShare/headFollow=0.12`，`maxBack=7.5/maxPitch=9`，`spring=0.5/damping=0.55` | 连续角扩大的是表现射界；原键仍三档。配置可通过原 poseConfig 的 `gunPoseProfile` 提供 |
| 四枪态 bind | `PlayerGunPoseProfile` 由正式主角上身与下身 XFL 提取矩阵、肩肘腕和站走差值 | 数据生成，不手抄另一套主角控制时间轴；原始/候选来源与 hash 由资产生成器登记 |
| 四枪态 default / compact | default `±30°`、bodyFollow `0.04`、headFollow `0.12`；compact `±45°`、`0.08/0.2` | 第二套 posture 只改数据，证明无需新增方向帧；尚非美术批准姿态 |
| 四枪态 recoil | 长枪和短枪分别拥有候选幅度/阻尼 | M4A1、Desert Eagle、M134/QJZ171/GM6 的实际组合手感仍是验收样本；不声称已按每把重武器完成标定 |

姿态不认识单位编号与武器名称。新增体型需提供真实锚点/绑定矩阵和弯肘分支，新增枪械优先继续使用其真实装扮枪轴与内部动画；不能用放大骨长掩盖缺锚点。

## 5. 热路径与基线

Cowboy 冻结基线已经复用 7 个写矩阵，不能把它描述为“原先每发创建全骨架”。候选增加 7 个 bind 矩阵及 4 个 body/head scratch，共 18 个显式 Matrix 在绑定时创建；两个臂解、共享修正、枪口采样对象也只在绑定时创建。正常路径由 7 个上肢/枪写入增为这些写入加 body/head 写入，代价换取连续 IK 与人体反馈，并非已证 CPU 加速。

正常同帧重采没有显式 `new Matrix` / `new Object`，没有递归层级扫描。Cowboy body/head 绑定矩阵在实际身体帧变更时从未写入的 guide 读取，新增物理成本为两个空 MC；原生 `transform.matrix` getter/setter、坐标转换和 AVM1 内部分配成本仍需 FP20 测量。四枪态每个 mode 的数据数组首次请求缓存；实例绑定分配矩阵，暖路径复用输出。`__gunPoseProbe` 提供 advances/samples/poseWrites 或 solves/rejected；Cowboy 另给实际 rig 时钟的 `lastAdvanceFrame` 与 profile 名称/射界，避免观察器采样顺序造成假重复。实例保留另有 `__persistentGunAttachCount`。

性能验收必须同武器/输入脚本比较冻结基线与候选：每 tick 推进次数、每发采样次数、站走 attach/重建次数、暂停计数、FP20 帧时间分位数及高射速峰值。源端口的分配计数、常数上界和 0 重建断言不等于真实 FPS 或 GC 零成本。

## 6. 复现与原生入口

仓库根执行：

```text
node tools/cfn-107/rig-tests.js /tmp/cfn107-rig-results.json
node tools/cfn-107/rig-montage.js /tmp/cfn107-cowboy.svg
node tools/cfn-107/persistent-tests.js /tmp/cfn107-persistent-results.json
node tools/cfn-107/test-aim-rig-integration.js
node tools/cfn-107/source-costs.js
python -B flashswf/arts/new/cowboy_utils/build_long_gun_author_guides.py --check --self-test
python -B scripts/tools/xfl/audit.py flashswf/arts/new/素材库-牛仔支线
python -B tools/cfn-107/prepare-native-host.py
python -B tools/cfn-107/prepare-native-host.py --check
```

`rig-tests.js` 执行既有 `tools/cfn-396/as2-source-runtime.js` 转出的**生产方法体**；Matrix、MovieClip 与外部瞄准接口是明确的测试端口。当前 464 个断言、15 个用例、5 个 mutation 负控通过：删除 tick 去重、删回执 token、按散弹粒数乘后坐、用被驱动身体替代作者 guide、去掉枪轴偏置，均被捕获。运行输出包含源 SHA-256，计数以最终整体验证产物为准。

![Cowboy 生产方法体离线几何对照](cowboy-geometry.svg)

图只表示解析几何及镜像，不是原生美术、遮挡、CS6 或 FP20 证明。

Windows 接手后，在隔离验收工作区发布候选依赖，再执行：

```powershell
scripts/run-gun-pose-contract-tests.ps1 -TimeoutSeconds 600
```

入口复用现役 focused TestLoader 的锁、临时入口事务与 fresh compiler 检查，异步完成后同时核验：

- `GunPoseContractTest.runAllTests()`：真实空 MovieClip 变换、污染被驱动矩阵后的独立 guide 读回、丢 guide 失效、同路径引用重绑定/旧 token、数学与回执合同。它的 pose 行和空 guide 都是测试样本，不能代替 Cowboy 正式作者轨/美术检查。
- `WorldAimInputTest.runAllTests()`：AS2 指针消息/撤销协议；不是实际 Host 鼠标事件验收。
- `PersistentGunNativeTest.runAllTests()`：真实 `things0`、装备 RSL、四态×两向×男女皮肤共 16 样本，检查 attach/ready/站走保留/换皮/作者换弹帧调用与旧卸载。初始化、射击、换弹提交使用 sentinel；真实弹药/节拍/双手续换仍须完整游戏验收。

临时 host 为 `tmp-cfn107-gun-pose-host/Cf6ActorAppearanceNativeHost.xfl`，输出为仓库根 `Cf6ActorAppearanceNativeHost.swf`。`prepare-native-host.py` 仅调用现役 `build_actor_appearance_fixture.py.build()` 生成 9 个隔离源文件并保存输入/输出 hash，绝不编译/写 SWF。冻结基线的 tracked CF6 host 拷贝已滞后于现役战术目镜 shape；本单不刷新那份无关 fixture，而以相同生成配方生成当前源。`--check` 验证本单临时闭包，不能计作 native 通过。

## 7. 独立审阅四枪态的结论

已核原 `主角-男` 容器标签 index 1 不含旧上身/腿部，避免新旧身体叠加；原站立 lower/upper 的父矩阵一致，原走路只移动 upper，候选 `walkOffset` 精确表示该差值。候选近腿、作者上身、远腿插入顺序对应原三组顺序。此处是 XFL 层序证明，真实跨层遮挡仍待原生图。

源端口交叉网格覆盖四 mode、两 posture、上下角、主副手不同后坐，在 10,080 组范围内没有双臂不可达，已加入 `persistent-tests.js` 的单个聚合断言。它证明有限样本的几何可解，不证明体感和高射速效能。审阅发现的字符串 `.length`、解算失败残留 `basis.valid`、回执缺装扮 placement 复核已修复并纳入回归。另 `test-aim-rig-integration.js` 联合执行真实 Cowboy/Persistent、TacticalAimController、GunPoseMath 方法体，覆盖两向自动/手动、暂停/过期、换皮/换弹 8 例 68 检查；外部显示与 Host 仍是显式端口。

**保留 gate：** 缺件首发、实际女皮肤变形、极角双手接缝、枪轴偏置与跨 Z 弹道偏差、首次 child load 时序、变形/多枪口/特殊武器内部机械动画、真实换弹串行与音效、Host 失焦/面板输入权、FP20 分配与帧时间、最小人眼观感。本单云端没有运行这些原生项目，没有据此删除唯一可用的作者旧资产。
