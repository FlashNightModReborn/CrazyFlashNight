# CFN-107：持久四枪态与资产生产闭包

## 09 日常维护

存档名与枪态选择已解耦。后文 08 的共用换弹时序继续生效，旧试用限制已撤下。请按 [CS6 源稿与派生文件](ART_WORKFLOW.md) 修改原始关键帧，运行 `python -B tools/cfn-107/build-gun-art.py --check` 查看将变更的文件。确认后加 `--apply` 代替 `--check`，一次生成主角和牛仔所需的派生物。

## 08 共用换弹路径

下文的 Pro 记录描述初版候选，保留供追溯。08 只在试用角色上替换换弹，旧角色与原版上身仍使用原生时间轴。

- `build-persistent-assets.py` 读取原始上身和牛仔手枪素材，调用 `reload_tracks.py` 提取姿势、缓动、帧事件和声音，生成带 BOM 的 `GunReloadData.as`。单持二在第 30 帧交换了枪、前臂和上臂的图层，按部件和出现顺序重新匹配。牛仔左轮沿原关键姿势分配旋转时间，枪的位置跟随腕部。
- 主角四个持枪元件和牛仔三个手枪元件只保留初始化和静态持枪两帧。装扮、枪口和手不会在换弹时换实例。删除旧换弹标签、帧脚本和空引导轨。主角使用只含声音的 `CFN107/ReloadSounds` 子元件。牛仔长枪继续读取身体连接点和原有肩部相对姿势，身体和头部定位轨仍用于站、走、跑姿。
- `GunReloadDriver` 由当前姿势控制器逐游戏帧调用。整帧进度使用原有浮点余数顺序，非整数部分只用于画面。暂停、同帧重采样、替换武器和旧结束回调均不得多算一次。原换弹管理器决定逐发、弹匣、库存、技能、双枪提前结束和副武器请求。弹药只在原有回调中结算。
- `GunPoseTransition` 从当前姿势衔接换弹，正常结束后再衔接实时瞄准。打断后原射击入口同帧重算枪口，仍需通过弹量、冷却、半自动与装扮检查。右键在单持模式只提供搓招的按下沿。旧角色仍可进入原换弹帧控制分支。

| 动作 | 起手 | 逐发门禁 | 变速终点 | 弹匣提交 | 结束 |
|---|---:|---:|---:|---:|---:|
| 长枪 | 42 | 50 | 74 | 74 | 78 |
| 单持一、单持二 | 30 | 38 | 62 | 72 | 76 |
| 双枪主手 | 53 | 61 | 72 | 76 | 转副手或收尾 |
| 双枪副手 | 77 | 85 | 97 | 100 | 107 |
| 牛仔长枪（沿用零起点表） | 12 | 20 | 33 | 33 | 播完 37 |

维护时依次运行 `python -B tools/cfn-107/build-persistent-assets.py`、`python -B tools/cfn-107/build-cowboy-pistols.py`。两者都支持 `--check`。再运行 `python -B tools/cfn-107/test-persistent-assets.py` 与 `node tools/cfn-107/reload-tests.js`。资源发生变化时需要用 CS6 重编 things0 和牛仔支线。源码测试不能证明实机表现。

## 初版候选记录

**结论：当前主角共享模板已经接通显式开关下的四态源候选；原生迁移资格仍未取得。** 本轮实现一个平铺 `man`、两手独立人体后坐、可重跑资产转换器、现役装扮角色与换弹作者轨交接。未编译或修改任何 SWF，未运行 Windows、CS6 或 FP20，未删旧方向帧，未默认启用试点。

冻结 main：`68bc44be588dd42e735ce3a078ad14bdcc0d2a24`；tree：`14770cb701f75f30a3c1947734074a62505448e6`。本页所有“作者源”指该基线；候选源码指本分支。整体决策、真实发射和输入权威见 [README.md](README.md)，原生操作单见 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。

## 1. 路线与适用范围

物理上保留一个 `unit.man`，枪架、上下臂、手、头身及八个下身部件是它的直接子级；步态、姿态、每手冲量是独立逻辑状态。没有 `man2`、全局 `gunPath` 改写或向上搜索角色根。原装扮 holder→part→man→unit 的固定层数保留。近侧下身、上身、远侧下身、影子的相对源层序由转换器保留，实际遮挡仍需原生检查。

这一选择减少新姿态必须重铺主角大时间轴的工作，但不是“平铺零改造”：动态保留需要新生命周期合同，挂枪不能抢持枪 canonical 引用，程序写过的上身也不能直接假定重新获得作者补间。后者通过 11–13 个空作者参考 MovieClip 解决，冷成本及换弹读写成本明确列在后文。没有为三个逻辑分组增加三个实体容器。

现役普通模板已有静态站走 `poseOnly` 保留，不能把候选收益写成“旧主角每次站走都重 attach”。本轮新增的是**显式动态持久候选**的保留、两手独立冲量与姿态、统一可生成数据及严格退役；旧动态容器仍按原规则处理。

`PersistentGunMan.eligible` 要求 `unit.__persistentGunPilot === true && unit.兵种 == "主角-男"`。这里 `主角-男` 是当前默认共享运行模板：`ControlledEnemyLifecycle` 默认以它创建角色并传入真实 `性别`，`DressupInitializer` 按男女外观配置。当前男女装扮都有这条候选入口，**两者的原生外观均未验收**。旧 `sprite/主角-女（弃用）` 没有当前导出入口；它与木偶、NPC、其他独立角色均未迁移。

只接长枪、手枪、手枪2、双枪的站立/行走。同模式、同装备、当前 token/man 一致的 stand↔walk 和重复状态请求保留身份；换模式、装备替换、跑、跳、受击、技能、演出等按现役边界退役。冻结当前主角根没有四态蹲姿标签，不伪造通用蹲姿支持；Cowboy 的现役站走蹲另见 [KINEMATICS.md](KINEMATICS.md)。

## 2. 源码入口与回退

| 位置 | 责任 |
| --- | --- |
| `UnitComponent/Routing/PersistentGunMan.as` | 显式能力、普通对象代次、现役初始化入口、保留/退役、一次性作者回退 |
| `StateTransitionPlan.as` / `StateTransition.as` | 将适用站走映射到容器；原 ReloadManager 先取消，旧动态实例重命名后移除，避免迟到 unload 重指后继 |
| `Action/Shoot/PersistentGunRig.as` | 绑定矩阵、两手姿态/冲量、下身步态、完整上身暂存后提交、作者 guide 换弹渲染 |
| `Action/Shoot/PlayerGunPoseProfile.as` | 转换器派生的每态锚点、作者角、下身轨与两份姿态参数；不是另一份手工资产真值 |
| `DressupReferenceManager.as` / `SkinReadyClass.as` | 原固定层级上的角色登记、关闭/重开、真实 skinKey、placement 身份与延迟 ready |

上表类路径均相对于 `scripts/类定义/org/flashNight/arki/unit/`。共用 `GunPoseMath` / `GunRecoilState` 与 Cowboy 使用同一数学和冲量实现，没有第二个射击、弹药或换弹控制器。

隔离 fixture 中的启用/退出：

```actionscript
unit.__persistentGunPilot = true;
unit.状态改变(unit.攻击模式 + "站立");

// 在下一次新 man 创建前选择第二份数据姿态；默认不设。
unit.__gunPoseProfile = "compact";

// 回退必须请求现役状态路由，让旧代次被正确清理。
unit.__persistentGunPilot = false;
unit.状态改变(unit.攻击模式 + "站立");
```

候选 linkage 缺失、正式初始化端口缺失或作者 guide 缺失会关闭试点并回到维护中的根动作，不进行逐帧重 attach。初始化先将 rig 挂到当前 man 再同步，随后重新验证普通 token，最后才跳空闲；首绑触发回退不会继续对后继 man 执行旧初始化。

`token.ready` 只表示初始化合同已安装。可发射还要求 `man.__gunPoseProbe.ready`：当前 token/man/item、实际持枪 canonical skin、placement 身份、真实枪口以及全部需要的姿态件有效。预射回调前捕获普通 token，prepare 后再核退役/身份/ready，由 ShootCore 拒绝回退途中那一发；旧 probe 被删除或 native 同路径重绑定也不能绕过。真实创建回执到达后 `commitGunPoseShot(slot,item,token,count)` 再核当前槽与 canonical skin/placement，才提交人体冲量。

每次实际发射事务贡献一次冲量，霰弹颗粒数只计入 `projectiles`，不乘人体冲量。同帧两手/多发可各次 commit，recoil/步态只按 `_root.帧计时器.当前帧数` 推进一次。两手各有自己的 `GunRecoilState`，换弹仍按原整组封锁及串行续换，不开放一手换弹一手开火。

## 3. 精确资产真源与生成物

生成入口：[build-persistent-assets.py](../../../tools/cfn-107/build-persistent-assets.py)。四个上身真源和四个下身 donor 位于 `flashswf/arts/things0/LIBRARY/移动射击动画层/`：

| 上身源 | 新候选 linkage / `CFN107/` 内同名 XML | 源总帧 | 空作者 guide 数 |
| --- | --- | ---: | ---: |
| `长枪上身.xml` | `持枪容器-长枪` | 78 | 11 |
| `手枪上身.xml` | `持枪容器-手枪` | 76 | 12 |
| `手枪2上身.xml` | `持枪容器-手枪2` | 128 | 12 |
| `双枪上身.xml` | `持枪容器-双枪` | 107 | 13 |

下身 donor 为 `长枪-手枪2站立右腿.xml`、`长枪-手枪2行走右腿.xml`、`长枪-手枪站立左腿.xml`、`长枪-手枪行走左腿.xml`。组合后的八轨为 `holsterPrimary`、`nearShin`、`nearFoot`、`nearThigh`、`farShin`、`farFoot`、`farThigh`、`holsterSecondary`。站立分别提取原战斗架势与休息架势；行走保留 22 帧循环，后退反向推进。当前转换只接受有限、无 skew 的经典线性 motion tween；非支持 easing 直接拒绝，不能近似烘焙后称原样保留。

根站立上身 matrix 为 `[0.277084350585938,0,0,0.276992797851563,3.4,-62.3]`；行走只有上身父平移改为 `(7,-63.5)`，下身保持原基准。profile 因而保存折回 man 局部坐标的 `walkOffset`，而非把腿和上身一起二次平移。源根“容器”标签是原生第 2 帧，未叠留旧上身或腿。

转换器确定性写出 **8 项**：四个候选 XML、一个非导出空 `CFN107/AuthorPoseAnchor.xml`、BOM `PlayerGunPoseProfile.as`、things0 `DOMDocument.xml` 的文件夹/五项 Include、`data/items/asset_source_map.xml` 的四个候选归属行。原四个作者上身及下身 donor 均不改。校验包括引用路径边界、实际 symbol、重复 linkage/名称、必须的手/枪2 角色、矩阵有限/范围/非奇异及支持的 tween 类型。

新增 guide 和候选导出不是冻结源普查数量的一部分。`ASSET_SYMBOLS.json` 的 `candidateSourceArtifacts` 单列当前 12 个候选资产/数据文件 SHA-256，包括 Cowboy 的局部 holder、动作源、DOMDocument 和空 guide；冻结 185 个源符号在 `symbols` 中独立登记。

### 原作者键盘三档角

这里是**相对各枪态中档绑定枪架的角度增量**，单位度。实际生成 profile 保留数值精度，下面表格显示九位小数。ShootCore 的原键盘弹道偏移不由此表替代。

| 枪态/手 | 中 | 上 | 下 |
| --- | ---: | ---: | ---: |
| 长枪 | 0 | -20.089386282 | 21.613326141 |
| 手枪 | 0 | -25.601847754 | 20.296831292 |
| 手枪2 | 0 | -21.113007250 | 26.568957172 |
| 双枪主手 | 0 | -30.356732044 | 17.262727050 |
| 双枪副手 | 0 | -18.827929218 | 26.320825456 |

把全部作者视觉角设成 ±30° 会改变原观感，专项负控会抓住这一改动。默认连续姿态窗为 ±30°，仅按源三档最值向外覆盖必要范围；`compact` 明确选择 ±45°、`bodyFollow=0.08`、`headFollow=0.2`，默认为 `0.04/0.12`。这是第二份数据扩展示例，仍使用原键盘三档，不增铺主角大时间轴。它不是已经过美术验收的新默认姿态。

## 4. 换弹作者权威与矩阵写权

程序设置过 `transform.matrix` 后，停止设置不能证明作者补间自动恢复。候选从每条上身原轨派生空 guide，复制作者关键帧/补间变换，剥除脚本、音效、标签和纸娃娃内容；所有 guide 共用一个空 symbol。程序始终不写 guide。换弹期间读取当前 guide matrix，叠加原站走偏移，先暂存全部上身结果，再一次提交。

这个渲染步骤不调用 goto/play，不推进作者时间轴，不执行库存提交，不重新播音效。原作者控制帧仍决定换弹开始、续换、提交和结束，原 ReloadManager / ShootCore 仍决定控制权。原始 frame script、音效和标签按源保留，仅候选初始帧替换为正式适配器入口。

| 源动作 | 换弹入口（1-based） | 库存提交帧 | 结束帧 |
| --- | ---: | ---: | ---: |
| 长枪 | 42 | 74 | 78 |
| 手枪、手枪2 | 30 | 72 | 76 |
| 双枪主手 | 53 | 76 | 两段终止于 107 |
| 双枪副手 | 77 | 100 | 107 |

手枪2 源总帧 128，其中 77–128 没有上身 placement，但原结束逻辑在第 76 帧返回空闲；本轮保留这段源尾部，不据离线判断删除。

首次有效 skin 绑定缺 guide，以及换弹中 guide/部件丢失，均使 ready 与连续瞄准 basis 失效，拒绝部分上身写入，关闭候选并通过现役状态路由取消/退役后回到作者动作。不能用缺件时继续向旧枪口射击当作“兼容回退”。离线测试覆盖普通程序姿态→两手续换的变化、首绑与中途缺 guide、零部分上身提交；CS6/FP20 原生补间和显示顺序仍是 G04/G05 必验项。

Cowboy 同类风险由其现役生成链生成 **2 个空 guide / 76 个作者 key**，用于身体/头基线；它的动作源、空符号和 DOMDocument 属于同一 Cowboy SWF。具体自检见 [KINEMATICS.md](KINEMATICS.md)，不是在双枪工程再复制 Cowboy 控制器。

## 5. 装扮、关闭角色与延迟回调

| 实际角色 | 引用策略 | 关闭/换装行为 |
| --- | --- | --- |
| `heldPrimary` / `heldSecondary`（man 的 `枪` / `枪2`） | 使用原真实槽 canonical 引用，供射击与武器生命周期消费 | 关闭后 canonical 不可用、ready 拒绝；重开取当前 skin |
| `holsterPrimary` / `holsterSecondary` | `原引用#角色`，保留原 skinKey | 双枪默认两挂枪关闭；手枪模式关主挂枪、手枪2 模式关副挂枪；其他按原 appearance |
| `backLongGun` / `backBlade` | 非 active 角色命名空间 | 不抢持枪/持刀 canonical；关闭期间 refresh 继续关闭 |
| `bladeSecondary` / `bladeSheath` | 分别保留真实 `刀2_引用` / `刀3_引用` 的 skinKey，再加非 active 角色名 | 对应 `刀2_装扮` / `刀3_装扮`，来源是同一装备的 `dressup2/dressup3`，不发明两个库存刀槽 |

`setPersistentRoleVisible(unit,role,visible)` 只改变现代次的显示/引用状态。关闭后换装仍更新实际挂载但不重新打开；重开恢复当前 skin 引用，不靠重建整个 man。退役只清理 exact man token 的 registry；旧 unload、旧 refresh 不能清掉后继引用。

延迟 ready 不能只在 `onLoad` 中读 `this.__placementIdentity`：AVM1 同路径重绑定可能让旧回调读到新 skin 的 stamp。本轮在 attach 返回后、load flush 前，用 `SkinReadyClass.bindPlacement` 安装闭包，捕获普通 `expected` 身份；发布前比较 registry identity、holder owner 和 enabled。负例直接 `oldCallback.call(successorSkin)`，必须没有 ready 发布。未使用 placement 的旧消费者保留原 fallback。这是源合同证明，同路径 AVM1 行为仍要原生门。

Cowboy 原长枪 holder 直接 attach 装扮，没有 `长枪_引用` 登记。局部改为现役装备引用配置，声明 -80/+80 skin 缩放并在每次 refresh 复用；枪口仍为 `man.枪.枪.装扮.枪口位置`。没有全局枪口层级改动。

## 6. R0 普查范围与未迁移清单

可重跑入口 [inventory-assets.py](../../../tools/cfn-107/inventory-assets.py) 复用现役 `tools/fire-cadence/inventory-xfl.py` 的完整 CDATA/引用读取和 `inventory_text.py` 解码；新函数 `extract_document` 仅允许同一解析器读取精确 git blob。完整 `git ls-tree` 定位候选，稀疏缺件通过冻结 `git show`/有界 blob 批读取，不复制全仓或将全部美术物化。

本次冻结树中 `flashswf/` 与主 XFL 工程下 XML 索引 **85,292**。广域工作树扫描为 **6,788 个已物化、78,510 个未物化、0 解码错误**，它是单独的 `broadHeadCommit` 观察值，后续候选提交可增加计数；不是冻结树内容全审。78,510 个无关/未审文件不等于 #107 迁移欠账。

完整树选择 75 个主角/四态/共享动画源，再按控制与装扮 holder 的限定引用闭包读到 **185 个冻结源符号**；其中 **126 个**在稀疏工作树外读取，另有 **6 个**冻结发布元数据/FLA 输入在稀疏工作树外读取。五个命名主角根、八个上身源全部实读，相关读取失败为零。185 不是加入候选 guide 得到的数量；新增候选资产另列。逐符号路径、blob、SHA-256、帧、标签、直接引用和迁移分类见 [ASSET_SYMBOLS.json](ASSET_SYMBOLS.json)，完整帧脚本合同由工具输出 `player-and-upper-contracts.json`。

| 冻结源/消费者 | 本轮结论 |
| --- | --- |
| `things0/LIBRARY/主角-男.xml` | 根作者源保留；当前男女装扮共享入口，显式候选四态仅 stand/walk |
| `things0/LIBRARY/sprite/主角-女（弃用）.xml` | 独立旧模板未迁移，不与当前女性装扮混淆 |
| `things0/LIBRARY/sprite/木偶-主角-男.xml`、`主角模板npc.xml` | 已读；现役独立路径保留，未迁移 |
| things0 四个 `移动射击动画层/*上身.xml` 与上述四个下身 donor | 生成器真源；旧源及方向帧保留 |
| Cowboy `主角模板牛仔/主角-牛仔.xml`、`动作/手枪上身.xml`、`动作/长枪上身.xml` | 三者已读；根直接引用的是手枪上身。当前长枪先导走专属 `长枪` / `长枪动作模板`；不能把旧长枪上身误称现役直连消费者 |
| `Codex专用素材/LIBRARY/Codex/前治安官/敌人-前治安官.xml` 与其 `原生/移动射击动画层/手枪上身.xml`、`长枪上身.xml` | 两个复制上身及根直接消费者均实读，未迁移 |
| 体育老师、大学人员、原体融合生物、瓦巴杰克 | 完整树匹配的命名 actor、主角/移动射击动画族及限定控制 holder 闭包实读，逐项见 JSON；未接候选、未声称这些工程全部美术审完 |
| things/things1 装备、其他佣兵/战宠/共享技能 | 继续现役端点，不由主角开关全局扩大；实际特殊武器/装扮兼容按 G09/G10 验收 |

索引和静态直接引用不能证明 `attachMovie` 的运行可达性、RSL 作用域、实际 SWF 与源相等、首次 load 顺序。没有这些证据不能删方向帧，不能批量迁移其余模板。

## 7. 精确 SWF 发布闭包

本候选应由后续获准机器构建并核验的生产 SWF 共 **5 个**，本轮未生成其中任何一个。

| 源工程/变化 | 必须同套核验的产物 |
| --- | --- |
| `scripts/asLoaderBootstrap/asLoaderBootstrap.xfl` | `scripts/asLoader.swf` |
| `scripts/asLoaderShared/asLoaderShared.xfl` | `scripts/asLoaderShared.swf` |
| `scripts/asLoader/asLoader.xfl` | `scripts/asLoaderLogic.swf` |
| `flashswf/arts/things0/things0.xfl`，四候选、空 guide、登记 | `flashswf/arts/things0.swf` |
| `flashswf/arts/new/素材库-牛仔支线/素材库-牛仔支线.xfl`，holder、动作源、两个空 guide | `flashswf/arts/new/素材库-牛仔支线.swf` |

`things.swf` 是现役装备和 native 夹具的 RSL 依赖，本轮无该工程源修改；`things1.swf` 未命中生产修改。不得机械增编它们，也不得省略运行依赖核验。`新版人物文字信息.swf` 仍由 things0 的同名 sprite RSL 引入。

Cowboy 间接消费者已经实读：冻结 `flashswf/arts/things-new.fla` ZIP 中的 `LIBRARY/素材库-牛仔支线.xml` 为 `linkageImportForRS=true`，linkage `素材库-牛仔支线`，URL `flashswf/arts/new/素材库-牛仔支线.swf`；Cowboy 同名导出 anchor 未改。主工程再导入 `things-new.swf`。所以 things-new 必须参与运行加载读回，但本轮没有改变其 URL/anchor，无需重编它或主工程。ZIP SHA-256 为 `99a24b1785eed3d81c69f91607a7edb660c50f6d738c5787933fef886961931a`，member SHA-256 为 `73299f4a5cc11c9e05503e4fd817d4f9b265b1e4fa105db488a44ce2a6890b84`，精确属性见 JSON。

Host 二进制、isolated TestLoader/native host 属另外两类交接产物，不混入上述生产 SWF 数量。发布前必须核三包类归属、fresh Compiler 0/0、目标路径/时间/大小/hash、真实导出/读回及游戏资源实际加载；本页源码闭包不能替代这些收据。

## 8. 已执行的可复现验证

仓库根执行，输出放检出外；`--reuse-xfl` 只能复用同次检出的旧解析器报告，相关 185 个源仍重新读冻结 blob。常规一键入口无需该优化选项。

```bash
python -B tools/cfn-107/build-persistent-assets.py --check
python -B tools/cfn-107/test-persistent-assets.py
node tools/cfn-107/persistent-tests.js
python -B tools/cfn-107/inventory-assets.py --output ../cfn107-asset-closure
python -B flashswf/arts/new/cowboy_utils/build_long_gun_author_guides.py --check --self-test
```

| 验证 | 本次结果 | 能证明的范围 |
| --- | --- | --- |
| 四态生成 `--check` | 8 个输出逐字节一致 | 源组合确定性、登记和 profile 一致 |
| 资产专项 | 67 checks / 8 cases，通过；7 个负控被捕获 | 缺手/枪2、坏矩阵、错路径/穿越、重复 linkage、不支持 easing 均拒绝；作者脚本/音效/标签与 guide 源约束 |
| 生产 AS2 方法体专项 | 184 checks / 12 cases，通过；4 个负控被捕获 | 路由身份、两手/真实提交身份、闭/开换装、旧 ready、guide 回退、角度与旧 ContainerSpec/StateTransitionPlan 测试兼容 |
| 姿态交叉网格 | 10,080 组在上述 suite 内聚合检查 | 四态×两 profile、有限角网格、两手 recoil 边界可达/有限；不将网格点包装成上万独立断言 |
| 冻结资产普查 | 185 精确源、0 相关读取失败；12 候选资产独立指纹 | 源索引、控制 holder 闭包和具体 RSL 消费链 |

四个源码负控分别删除动态保留、删除 receipt token 检查、让 refresh 打开关闭角色、将作者三档角强行统一 ±30°。网格参数为主角 -30..30 步 3、副角 -30..30 步 15、主手 back=0/5/15/20、副手 back=0/5/15、pitch=-min(back/4,5)；源三档精确角另有独立断言。

Node 通过现役 `as2-source-runtime.js` 执行生产方法体，MovieClip/Matrix/原初始化等为显式端口。它不模拟 AVM1 load flush/同路径引用，也不证明原生补间、音效、实际层序或 FP20 性能。全轮其它源回归由 [README.md](README.md) 的 `cloud-verify.py` 汇总，本页不以重复计数扩大证据。

## 9. 原生夹具与必须保留的门

tracked `PersistentGunNativeTest.as` 由 `scripts/run-gun-pose-contract-tests.ps1` 加载，复用现役 focused TestLoader 和 Cf6ActorAppearanceNativeHost 生成配方；things0 与 things 装备 RSL 加载到实际共同作用域后才执行。16 个组合覆盖四态×左右×男女外观，实际 attach 当前主角与候选/皮肤，检查 bounded ready、站走/重复身份、枪口、关闭期间换装、guide 原生运动/矩阵、串行提交帧、退出重入和旧 unload。ready 最多等 45 帧，换弹阶段最多等 90 帧；失败报告而非无限等。

这份夹具对原初始化/移动/换弹提交使用 sentinel，验证原生 placement 和帧回调；它**不证明真实弹药、射速、音效或整局换弹治理**。无参 `runAllTests()` 结束时恢复所触及的 `_root` 状态并调用 `_root.cfn107PersistentComplete`；必须等全套结束标记，编译或开始标记不算通过。摘要为：

```text
[CFN107-NATIVE] persistent passed=<N> failed=<N> pending=real-fire/reload-governance/visual/FP20-perf
```

本轮该 native suite **未执行**。后续依 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md) 的 G02–G05、G09–G11 补齐：男女/镜像近远侧遮挡、原作者三档角、程序射击后真实换弹运动、两手续换及取消、首发就绪、关闭重开/换装、同名替换旧回调、特殊武器与旧共享模板。连续目镜/Host 的 G06–G08 不由资产夹具替代。

## 10. 成本、止损与交接

| 成本项 | 源级已知 | 原生必须测量 |
| --- | --- | --- |
| 每次四态 rig 绑定 | 长枪/手枪/手枪2/双枪显式 Matrix 分别 30/32/32/34 个，另有固定臂/点/recoil 数据袋；profile 延迟缓存 | 冷 attach/皮肤加载、初始帧延迟、真实内存 |
| 空作者 guide | 11/12/12/13 个 MovieClip，无图形、脚本、装扮；Cowboy 独立 2 个 | native MovieClip 冷成本、补间调度开销 |
| 正常预射与 tick | 固定有界 IK、共握点暂存；同帧可重采样但只推进一次，无热路径显式 Matrix 构造 | native getter/setter 内部复制/分配、GC、持续高射速成本 |
| 换弹每次同步 | 对所有 11–13 轨读取作者 guide matrix 并写上身；不推进时间轴 | 每次 matrix 读取/写入的实际时间和分配、作者显示时序 |
| 站走/重复路由 | 同模式、同装备可保持 token/man，attach 计数不增 | 真实回调顺序、与基线整局帧时/观感对比 |

probe 公开 `advances/samples/solves/commits/projectiles/commitsMain/commitsSub/ready`，以及 `guideCount/guideReads/authorPoseWrites/fallbacks`。`lastAdvanceFrame` 是现役帧计时器的真实 stamp，和 observer 的 server gameFrame 分开；`profileName/profileMinAngle/profileMaxAngle` 用于验证选定参数窗。它们只观察，不控制动作。

若 FP20 实测 guide 成本或换弹时序不可接受，先关闭候选回到已保留作者路径，再依据收据裁剪；不能为了宣称减少 MovieClip 而重新依赖不可证的写权恢复。人工集中查看短片的角度/遮挡/换弹，其余构建、指纹、probe 首坏帧由 agent 自动整理。取得适用原生门前不删旧方向帧、不扩大独立模板、不将 #107 关闭。
