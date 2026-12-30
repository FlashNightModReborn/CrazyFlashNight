# CFN-107 云端候选：持久枪态、连续目镜与真实发射反馈

## 09 主角与牛仔四枪态

普通存档和临时旅程均使用当前受控角色选路。以下 08 及更早记录保留作历史对照，旧文中的试点字段、限定存档和专用开关已停用。美术修改见 [CS6 源稿与派生文件](ART_WORKFLOW.md)，换弹时序见 [持枪资产](PERSISTENT_ASSETS.md)，操作见 [键鼠分工](POINTER_AUTHORITY.md)。

- `GunRigPolicy.controls` 核对世界里的同一角色实例和模板。男女外观沿用共享的 `主角-男` 模板，牛仔使用 `主角-牛仔`。同名旧实例、同模板队友和其他兵种不接管输入。`AgentHarnessService` 只在绑定的自动化会话里提供观测。
- `PersistentGunMan` 管主角四态和牛仔三种手枪上身。牛仔长枪沿用自身骨骼和 `CowboyLongGunRig`。`GunReloadDriver` 推进动作，装弹和扣弹仍由原换弹、射击逻辑结算。仅当该角色装配失败才记入实例级停用标志，角色重建重新判定。
- 从牛仔的笔记本开始新旅程时，`data/stages/books/cowboy-test.json` 配置两把独立左轮、弹药和战术目镜。仅初始化新旅程，不给已有旅程或原角色补发。
- `scripts/run-gun-pose-contract-tests.ps1` 在未安装自动化桥的原生场景验证持枪装配。`scripts/run-shoot-reload-timeline-tests.ps1` 中直接跳帧的用例显式走旧上身，核对原有帧事件。新上身还需用 `node tools/cfn-107/reload-tests.js` 及游戏内射击、打断、逐发和双枪实测交叉核对。

## 本机主线四枪态试用 08

换弹从本轮开始使用 [持枪资产与换弹](PERSISTENT_ASSETS.md) 中的 08 方案。主角与牛仔四枪态共用同一套换弹进度、事件和打断处理。美术数据仍分角色。键鼠映射、战术目镜的主动目标范围、手动射击的纵深辅助与 07 相同。

- 换弹从当前可见姿态起步，收尾跟随最新瞄准。换弹途中符合条件的开火立即准备枪口，不等待收尾。按住上一枪不自动取消换弹。独立的另一只手可以打断。单持优先交给原有搓招表。
- 运行 `node tools/cfn-107/reload-tests.js` 对照九档变速、事件、逐发、打断和牛仔长枪。使用 `scripts/run-gun-pose-contract-tests.ps1` 检查原生实例、半帧采样和同帧恢复。弹药与库存另由原换弹套件核对。
- 前台继续用 `cf7_agent_cfn107_four`。只在已绑定同名隔离会话时，`cf7_agent_cfn107_reload` 可用于主角自动化回归。该槽不启用普通存档或牛仔新入口。

## 本机主线四枪态试用 07

在 Pro 候选的持枪实例、双手求解、发射回执和原生换弹基础上，主角和牛仔共用长枪瞄准规划，并支持手枪、手枪2、双枪。原候选的范围和回执保留在下文。新规则以本节和 [输入边界](POINTER_AUTHORITY.md) 为准。

- 「设置 → 键位 → 鼠标操作」是本机偏好，支持鼠标瞄准的角色和武器共用。默认左右键和瞄准时转身，交换主副攻击只对双键模式生效。面板按保存的实际键位显示对应关系。
- 试用角色把已启用的战术目镜放进快捷栏即可使用鼠标。左键对应主攻击，右键对应副攻击，长枪缺少副武器时右键不发弹。J、K 保留原有键盘行为。同一攻击的两种输入共用射速、弹药和换弹。只有主动施放目镜才有原准星、自动锁敌、伤害倍率和限时效果。
- 只用键盘时，站稳约 1.7 秒后收枪。有效瞄准期间保持举枪。鼠标静止至光标休眠时，释放手动瞄准、朝向与鼠标攻击，保留主动目镜和键盘。若已站稳，从当前姿势连续收枪，平射和下瞄用 14 帧，仰角较大时用 18 帧。待机后移动鼠标，10 帧抬回当前枪线。移动、准备射击、搓招或换弹立即打断待机。
- 主角站立动作由 `tools/cfn-107/build-persistent-assets.py` 从移动射击拆分前的四个站立元件采样。手枪来自 `sprite/手枪站立`，其余来自 `主角动画层`。保留现用元件和图层，以旧版放松姿势为终点。单持二和双枪待机时，远臂随枪绕肩向外偏 12°。牛仔手枪用各自肩位，空手保持原放松姿势，长枪仍用双手握点求解。每次准备发射先恢复持枪矩阵，再由射击流程读取当前枪口。
- 两套控制器共用 `GunPoseTransition`。每次改变收举方向都从上次显示的矩阵取起点，当前瞄点提供终点。枪管沿面前的弧线运动，保留牛仔长枪的镜像。通过腕部方位与带方向的屈肘角求新的腕位，再解双骨。长枪两个握点只接受同一平移。单持二的远手保留枪，近手在过渡时离开或重新托住枪。双枪副手略滞后。身体与头部错时，主角两脚分步收拢，待机呼吸以 64 帧连续循环。
- 运行 `node tools/cfn-107/test-aim-rig-integration.js` 检查镜像、逐帧转角、枪械连贯性、肢体长度、握点、落脚、中途逆转与同帧打断。首发准备不等待补间。时间轴换弹、单持搓招和主动目镜优先。原生检查另由 `scripts/run-gun-pose-contract-tests.ps1` 执行。
- 越过中线 8 个世界单位后调用原转身函数，然后在当前镜像求解。双臂沿各自的美术肘向弯曲，近处沿枪管回收。锁向、换弹、动作接管及移动射击条件仍由角色控制。无法越过实际枪口的手动请求不扣弹。自动目镜保留原目标和 Y 到 Z 的映射，不以手动姿态的角窗筛掉目标。
- 手动瞄准的横向位置和高度来自玩家。准星接近活敌人的受击框时，出膛只借用敌人的 Z。空中敌人按画面上的受击框选取。准星移开即失去纵深辅助，子弹出膛后不跟踪。指向空地时，普通直射弹在可行走地面对应的点触地。上方无地面时保留仰射。主动施放目镜的自动锁敌仍沿用原逻辑。
- 四种主角持枪容器由 `tools/cfn-107/build-persistent-assets.py` 合成。近侧腿和枪套压住腰部，位于持枪臂和枪的后面。双枪的副手手指和枪位于腰带与近腿前，手指遮住副手枪，头和近侧持枪臂又在手指前。远侧前臂和上臂都留在躯干后，前臂在上臂前，避免腰侧换弹时肘部压到胸前。牛仔沿用上身在下身前的分层。调整层序时运行 `tools/cfn-107/test-persistent-assets.py`，用原生测试复核站姿和换弹后实例的深度。
- 独立运行 `scripts/run-gun-pose-contract-tests.ps1` 时，测试宿主先按游戏启动流程加载 `data/weapon-animations/gun-performance.txt`，核对 M4A1 和 Desert Eagle 的上膛声音槽后再挂载角色。缺少这份数据会走原生装扮回退，无法用空匣与保留余弹的区别检验上膛策略。
- 单持向下瞄准时，枪口贴近中线会让肩膀回收。躯干按肩膀相对腰带的实际位移限制前倾，双手握点和枪口继续使用原求解结果。验收时将准星从两脚之间左右扫过，分别观察腰带衔接、前臂、手背和枪口，并对照正上举、移动换弹和单持搓招。
- 建议使用新档 `cf7_agent_cfn107_four`。短按 3 双持，长按 3 在两把单持之间切换。双枪主副手分别从各自枪口发射，分别消耗弹药和更新后坐。单持副攻击按现有手枪指令表处理，保留学习、启用、发射器例外、方向、奔跑修饰和招式接管规则。鼠标不写键盘 B 的消费序号。
- 牛仔经「牛仔的笔记本」进入独立测试关。新开的鼠标试用旅程配发两把牛仔的左轮、马格南手枪弹药和原有 AK47。牛仔的三种手枪持法分别使用独立上身，原来下身的站走蹲跑元件在子时间轴中切换，避免回跳主时间轴期间枪口失效。重建和检查入口为 `python -B tools/cfn-107/build-cowboy-pistols.py` 及其 `--check` 选项。
- `cf7_agent_cfn107_wide`、`cf7_agent_cfn107_mouse` 和 `cf7_agent_cfn107_sub` 也支持鼠标试用。下挂副武器可用最后一个档对照 K。现有旅程不补发武器。`cf7_agent_cfn107_auto` 保留自动目镜对照。普通玩家档和其他肉鸽角色没有开放鼠标试用。
- 回归入口包括 `tools/cfn-107/test-aim-rig-integration.js`、`test-tactical-fire.js`、`test-world-aim.js`、`WorldAimInputTests` 和 `scripts/run-gun-pose-contract-tests.ps1`。需要真人在前台确认键鼠、角色衔接、近距离和跨纵深命中。

## 原 Pro 候选记录

工作单：[CFN-107-PRO-R0R6](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/107#issuecomment-7830605640)。日期：2026-12-18。状态：**源候选交付，等待原生验收；#107 保持 Open。**

| 身份 | 值 |
| --- | --- |
| 冻结 main commit | `68bc44be588dd42e735ce3a078ad14bdcc0d2a24` |
| 冻结 main tree | `14770cb701f75f30a3c1947734074a62505448e6` |
| 独立分支 | `codex/cfn-107-pro-r0r6` |
| 已验证候选源码 commit | `8876c0d68f2db89362dbd3298876b899dcafbd2a` |
| 已验证候选源码 tree | `764c9d59e5414b1c0b529a6ecf64fc012d992513` |
| 最终交付 HEAD | 仅在上述源码后补文档与证据；完整 HEAD / tree 由 Draft PR 与 Issue 回执登记 |
| 原生游戏及正式发布 | CS6/FP20/游戏鼠标 E2E 未执行；GitHub 隔离 Windows 已执行 C# 编译/测试，结果见下文。没有使用开发机、修改 SWF、合并 main 或关闭 Issue |

## 交付结论

本轮采用“平铺部件 + 单一 man + 逻辑轨道”，实现 Cowboy 长枪先导及四种主角枪态的隔离生产候选。九月方案的唯一正文已经追加 [同源裁决](../../枪械射击姿态容器化-目标范围与分期草案-2026-09-20.md)，不再强制三个物理 MovieClip 容器。

双手姿态、人体后坐和下身步态可分别更新，外部仍使用现役 `unit.man`、枪口路径、射击准入、弹药、节拍、串行换弹和装备生命周期。新增鼠标模式只读现役 Host 准入点，默认继续自动目镜和原键开火。四态样板默认关闭，不能把源工具、离线图或 Node 方法体测试记作整项原生迁移完成。

平铺路线仍需要少量作者参考轨。程序写过的 MovieClip 不能再被当作可靠的作者基线，也不能假定停止赋值就能恢复补间。候选从真实原轨派生空参考 MovieClip，Cowboy 用它读身体/头基准，四态换弹按当前作者帧恢复上身矩阵；作者帧、音效和库存提交继续拥有时序。新增参考的数量和失败回退分别记录在 KINEMATICS / PERSISTENT_ASSETS 中，实际 FP20 写权与补间仍是原生门。

实现与原生交接分别见 [KINEMATICS.md](KINEMATICS.md)、[PERSISTENT_ASSETS.md](PERSISTENT_ASSETS.md)、[POINTER_AUTHORITY.md](POINTER_AUTHORITY.md) 和 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。

## R0–R6 的实际落点

| 阶段 | 本轮落地 | 剩余门 |
| --- | --- | --- |
| R0 | 冻结 commit/tree；复核九月方案、Cowboy/T600、双持生命周期、射击周期、输入权威与共享消费者；同源路线裁决和可复跑资产清单 | 稀疏检出的索引与实际读取范围分别登记；未读取的资产不能宣称无消费者 |
| R1 | `GunPoseMath`：绑定矩阵、解析两骨 IK、枪轴偏置、同枪双握点的共同平移；`GunRecoilState`：每槽发射事务冲量、阻尼、每帧至多一次推进 | FP20 的 Matrix 写入和实际分配/帧时间；轻重武器观感标定 |
| R2 | 现役 `CowboyLongGunRig` 接共用内核；同步预射姿态、作者换弹接管；真实目镜会话连续角、可选 Host 鼠标投影 | 当前 Cowboy XFL/装备 skin 的原生加载；鼠标与 Host 焦点/撤销端到端 |
| R3 | `PersistentGunMan` 正式路由适配、`PersistentGunRig` 独立双手；同模式站走/重复状态保留；关闭重开/挂载角色/迟到 ready 防护 | 真实 CS6 placement 层序、首帧就绪、双手续换和同名卸载时序 |
| R4 | 当前主角共享运行模板四态源符号与确定性转换器；统一下身轨道；真实刀/刀2/刀3 skinKey；第二份 compact 姿态数据入口 | 当前男/女装扮均待原生验收；旧弃用女模板、木偶/NPC及其他独立模板未迁移；旧方向/特殊帧尚未删 |
| R5 | 一键云端回归、负控、源指纹；tracked focused TestLoader、Host tests、姿态探针与几何图；GitHub 隔离 Windows C# 测试 | CS6 fresh 0/0、目标 SWF 读回、FP20/真实游戏鼠标链路、人眼和性能未执行；Launcher 全量保留已有 NPC policy 失败 |
| R6 | 独立候选分支、分逻辑提交、Draft PR、精确发布闭包、接手矩阵与 Issue 回填 | 所有原生 gate 后由维护者决定下一轮推广；本轮不合并/发布/关单 |

## 对先行结论的独立裁决

Gemini 原报告为维护者提供的 `gemini (3)(20261218-044615).txt`，本轮完整读过其 127 行；实现判断仍以冻结源码与测试为准。表中的反例没有因报告语气确定而跳过。

| 探索主张 | 裁决及实际证据 |
| --- | --- |
| 逻辑三组、物理平铺能保留 gunPath | 采纳。候选枪架仍是 man 直接子级；转换器校验真实路径和重复 linkage，错误 gun2/path 有负控 |
| 平铺意味着纸娃娃零改造 | 否决。挂枪会争 canonical、关闭期间换装和迟到 ready 仍需现役 manager 的角色/placement 身份合同 |
| 一张中性帧覆盖全部动作 | 裁剪。射击姿态参数化；作者 reload 数值帧、提交点、音效与特殊全身动作保留 |
| Cowboy poseOnly 已证明动态 man 可直接复用 | 否决。旧逻辑明确排除 dynamic；新增仅针对显式四态样板的 token/item/模式保留，旧 dynamic 不改变 |
| `processShot` 或耗弹数能代表成功 | 否决。测试让最后弹体返回空、此前部分创建成功；观察现役 factory 的 rounds 才触发人体反馈。免费弹及双手分槽覆盖 |
| 固定枪管方向即可复用终结者瞄准 | 否决。该字段清除跨 Z 投影。保留现役仿射 Z，枪管轴、目标深度、世界 fixedRotation 分开 |
| 鼠标遮挡退役后直接读取 `_xmouse` 即可 | 否决。采用 I1 session/epoch/geometry 准入和超时；HUD、失焦、暂停、世界更换、迟到回执分别拒绝 |
| IK 加跨 Z 后视觉与弹道必然完全重合 | 否决。近点、可达角/双握点、人体后坐、特殊弹种与 `|ΔY|<1` 退化仍有独立限制，不改全局碰撞模型 |

## 姿态和射击的权威顺序

现役 ShootCore 在回调前捕获普通 pose token，准备姿态后核对退役状态、当前 man/token 与 ready，再沿原 `gunPath` 取当发枪口。准备过程若触发作者回退，当前发射拒绝继续，即使旧 probe 已删除也不能沿重绑定路径扣弹。WeaponFireCore 再捕获普通对象 pose token 和实际 item，保留原准入/弹药/节拍与特殊 prepare/commit。FireEventComponent 继续更新真实枪口和散射；仅增加将实际枪口传给瞄准投影，未传枪口的旧直接消费者没有手动瞄准资格。

普通武器仅在受支持的活动枪口增加可复用观察 receipt，仍保留原来的弹药提交语义；特殊武器使用自己原有 receipt。真正创建后才提交人体冲量；`createdCount` 证明有创建，不把霰弹数乘到冲量。prepare 替换最终枪口时默认退出泛型人体反馈和手动投影，保留作者特殊端点。回调中 item/man/token 被替换则不反馈给新实例。

没有新增发射入口、随机调用、散射公式、伤害字段、行动锁或换弹费用。测试用真实生产方法体对照冻结投影公式，对有限非退化结果保持速度和 Z 参数；原来产生非有限值的同投影点拒绝投影，按现役降级处理。`|ΔY|<1` 的跨深度冻结保留，未在此单引入飞行进度 Z。

键盘上/中/下的弹道偏移与作者视觉角分别保留。四态原时间轴的枪架增量并不统一为 ±30°；生成器从各枪态、各手的真实标签提取 `keyboardAngles`，由共用数学消费，避免把新 IK 的理想角覆盖成默认美术。连续目镜使用同一姿态端口，但仍受绑定 profile 的可达角约束。

## 目镜与鼠标的边界

`WeaponSkillPower.scope()` 在真正授予技能 buff 后建立消费者，会话绑定当前 buff 实例、准星普通标记与世界身份。共享准星继续管理持续时间、索敌和攻击目标；未全局修改 `自瞄准星`。不是由任意 `自瞄中=true` 自动授予控制。

手动开关为 `TacticalAimController.setMouseAim(unit, true)`；关闭传 false。有效指针落在候选敌方中心 24 个世界坐标像素内时吸附，已锁目标在 36 内保留并给予稳定分数，同分按名字稳定选择；用现役敌方缓存的当次只读借用，不扫描显示树，不写 AI 的攻击目标。候选仍受准星索敌距离限制。空地采用本单位 Z，不推测地面深度。

枪态、换弹、演出、移动射击门、受控身份、世界、buff、准星、pose basis、item 或 token 失效时撤销指针。手动目标超 profile 角窗或在背后/极近处不接管该发弹道，回退现役自动目标。角窗外的视觉姿态会夹紧到边界，自动弹道仍按旧规则投影，因此这类回退可能出现枪线与弹道偏差；求解或基线失效另走作者回退/拒绝就绪。这是明确 UX 限制，原生矩阵要求验证，不能描述为任意角自由射击已完成。程序人体后坐只改变表现，不反向制造新的命中散布。

Host 变化详见 POINTER_AUTHORITY：单一在途请求、有限帧龄/超时退避、静止鼠标借现役 compositor tick 重验。没有点击开火，也不抢拾取、NPC、HUD、对话或 drag 的手势。旧 Host 不支持请求时回退自动；不得据超时容错省略新 Host 的原生测试。

## 特殊消费者与迁移保留

| 消费者 | 本轮策略 |
| --- | --- |
| M134 / XM214 暖机与高射速 | 原 cadence/warmup 权威，人体冲量与武器内部转动分离；现役暖机源回归纳入 |
| QJZ171 / GM6、武器内部机械动画 | 原 lifecycle 和 processShot 监听保留，人体后坐不再调用这些动画；实际叠加观感待人验 |
| P90 免费弹、套装补弹 | 不以弹耗差触发后坐；零扣费但真正创建仍可反馈 |
| 铁枪、长枪副武器、榴弹 | 保留规范枪口与副武器接口；非普通持枪端点不自动承接新反馈，副武器换弹/准备回归纳入 |
| XPML21 / XL2 / A24、射线 | 不改专属 controller；替换端点、作者 fixedRotation/固定枪口方向及 ray 身份保留；原生逐项核机械端点和射线 |
| D-12 盾/炮台、演出、CF6 固定枪线 | 原 presentation/rooted/固定方向门优先；直接投影调用无额外枪口参数，不能获鼠标资格 |
| 双枪、特殊双持 | 每手 slot/item/token/receipt 分离；继续整组换弹封锁和串行续换，不开放一手换弹一手开火 |
| 六种手枪搓招、死亡绽放、追猎 | 不改共享准星或作者技能动作；退出持久 stand/walk 重建，现有技能 API 保持 |
| 当前主角男女装扮 | 默认 spawn 共用 `主角-男` 运行模板、按 `性别` 取装扮；均有显式四态源候选入口，均未完成原生外观验收 |
| 旧弃用女模板、木偶/NPC、佣兵、战宠、其他独立模板 | 未迁移；无新 token/probe 时走现役路径，不全局改 gunPath/_parent |

## 可复现命令与证据

从仓库根目录执行；输出必须位于检出目录外，保留每轮日志。

```bash
python flashswf/arts/new/cowboy_utils/build_long_gun_author_guides.py --check --self-test
python tools/cfn-107/build-persistent-assets.py
python tools/build-asloader-modules.py
python tools/cfn-107/cloud-verify.py --output ../cfn107-cloud-final
node tools/cfn-107/rig-montage.js ../cfn107-rig.svg
```

`cloud-verify.py` 不构建 SWF、不连接开发机；记录测试前后源码身份、每个命令和 exit code、每组独立证据、baseline commit/tree 及明确的 native 未执行字段。`sourceStableDuringRun=false` 或任一 gate 失败均整体失败，不能只截最后几行通过输出。本轮固定源码的 **33 项全部通过**，`sourceStableDuringRun=true`；完整命令、源指纹、每项结果与日志指纹见 [CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json)。

专项包括生产 AS2 方法体的运动学/双手/路由/装扮/目镜/回执/输入，移除关键保护的负控，冻结基线枪械生命周期，现役 timer/cadence/warmup/spread，XFL 确定性/角色/路径负控，BOM/声明擦除后的全文件 shape，以及模块/折叠帧/拓扑/文档 gate。声明擦除的 JavaScript 运行不等价于 AS2 编译，更不等价于 AVM1 的同路径引用和 load flush。

| 核心专项 | 已执行结果 |
| --- | --- |
| Cowboy/共用运动学 | 15 cases / 464 checks，5 个负控 |
| 四态持久路由与装扮 | 12 cases / 184 checks，4 个负控；包含 10,080 组聚合姿态网格 |
| 目镜与真实发射回执 | 24 cases / 1,558 assertions，5 个负控 |
| 真实 Aim × 两种 rig 集成 | 8 cases / 68 checks |
| Host 指针 AS2 端口 | 14 cases，4 个负控；不等于 Host C# 或鼠标 E2E |
| 原生观察器/回放器自证 | 110 assertions，24 个负控；不等于原生观察结果 |
| 源资产与作者轨 | 四态 8 项输出一致；67 checks / 7 个资产负控；Cowboy 76 keys / 4 个源漂移负控 |
| 既有射击与生命周期 | cadence 33 cases / 434 assertions；生命周期候选与冻结基线各 26 cases；timer、warmup、spread、搓招、装扮、拖拽及输入专项均通过 |
| 资产闭包 | 185 份精确冻结符号，0 相关读取失败；12 份候选资产独立指纹 |

上述项目属于 33 个独立执行命令，不把内部网格点累计包装成原生测试数量。交付时另核对 12 个候选资产指纹与测试树一致；补齐稀疏检出遗漏的冻结 runtime manifest 文本后，无参全量 `validate-doc-governance.js` 也通过，未构建或修改运行时二进制。领取后 main 曾前进到 `14b46c2fb7b0b3d8a02cdf5f24b811cd70d353d0`（#474）；20 个变动路径与本候选无交集，没有将其混入冻结基线。

### GitHub CI 的附加证据与未通过项

这些结果独立于上述 33 项源回归，精确 job、checkout 身份、计数和反例见 [CI_EVIDENCE.json](CI_EVIDENCE.json)。不能把 PR 检查栏描述为全绿。

| 检查 | 实际结果与处理 |
| --- | --- |
| source-topology | 初次 `--base` 增长检查发现缺少独立 ADR。本轮补 [POINTER_TOPOLOGY_ADR.md](POINTER_TOPOLOGY_ADR.md)，登记同一 SessionInputAuthority 的新增 partial 声明，并让云端入口默认带冻结基线检查增长。未放宽 guard；修正后 149 sites / 28 groups、8 项守卫测试通过 |
| source-contracts | 既有生产源合同 25 项通过，`nativeExecuted=false` |
| Windows C# 编译与聚焦集 | GitHub `windows-2022` 隔离 runner 实际完成编译；聚焦集 1,045 通过、0 失败、2 跳过，便携事务集 20 通过 |
| Windows 全量 Launcher | 精确实测候选 `8876c0d68f2db89362dbd3298876b899dcafbd2a`：9,917 通过、1 失败、47 跳过；本次 `WorldAimInputTests` 的 12 个实际 case 全部通过。不是全量通过，更不是 FP20/真实游戏鼠标 E2E |
| 唯一 Launcher 失败 | `NpcShopAccessPolicyTests.PolicyCoversAllCurrentMaterialAndRecipeSourceShopsAndBindsEveryInput`，Expected 36 / Actual 37。既有 workflow 的冻结 `674ea5d...` counterprobe 同样失败；本单冻结 `68bc44...` 到候选的相关 shops/crafting tree、配置、生产及测试文件身份一致。保留已有失配，未改断言或借此扩单 |
| SWF ownership | **未通过，保留为原生构建门。** 仓库旧 shared/logic SWF 缺少本轮登记的 6 个新类；未删类登记、豁免审计或手工改 SWF。后续 inheritance/function-size 检查被跳过，不能计通过 |

source-topology / source-contracts / ownership 的第二轮 CI checkout 是 GitHub 临时 PR 合并态 `7714e9d773db499d7ec9b4e13434cf8a7c1f01dd`，用于兼容检查；没有把它合并到候选分支。Windows workflow 分别对精确候选 `94d321...` 和 `8876c0...` 完成两轮，均为上述通过/失败/跳过计数，当前源的 12 个 WorldAim case 全部通过；两次 TRX、实际载入 DLL 身份及 artifact 指纹分别保存。`94d321...` 到 `8876c0...` 的变化限于拓扑 ADR/登记、文档链接和源回归 `--base` 参数，C# 生产/测试源未变。

两处旧测试夹具已按冻结源码修正：shoot fixture 缺 `__gunShotBindings`（AS2 未定义链宽容而 JS 抛错）；firearm lifecycle fixture 缺新增 ComboExecution 外部端口，并把任何 `--source-ref` 都误当旧 wall-clock 实现。均先在基线复现后修正测试适配，不改生产逻辑以迎合 JS。

## 分配与性能：已知量和待测量

| 位置 | 源级可证 | 不可据此声称 |
| --- | --- | --- |
| 姿态绑定 | Matrix、两臂解袋、点缓存和每槽 recoil 在绑定时分配 | 实际 AVM1 初始化时长或 GC 成本 |
| 活动 tick | 步态/recoil 每游戏帧至多推进一次；暂停无推进 | 整体 FPS 必然提高 |
| 同帧多发 | 可重复同步姿态/枪口；不会再次积分；receipt 每代次/槽复用 | 求解和 Flash 内部 Matrix setter 零分配 |
| 四态站走/重复状态 | 源方法体测试保留同一个 token/man，不再 attach | 所有状态和共享单位都零重建 |
| 鼠标 | 一在途请求，发送有帧限；敌方缓存扫描为 O(n)，骨骼解为固定有界工作 | 同屏大量敌人下的实际 Host/Flash 耗时 |

`node tools/cfn-107/source-costs.js` 实际执行冻结 Cowboy 和候选方法体：在 30 游戏帧、每帧两次重复 sync 与三次预射采样的反例场景中，旧身体推进 90 次，候选 30 次；暂停均为零。这个场景暴露重复推进，不声称生产中每帧本来就有两次 sync。显示端口中的 Matrix 构造/复制计数也单列，候选可能更高；它包含显式模拟 getter/setter，不能称为 AVM1 分配量或提速证据。

Native probe 需在相同装备、地图、输入、朝向和帧预算下比较冻结基线与候选，单列 attach、rebuild、advance、sample、solve、成功发射及暂停活动。FP20 p50/p95/p99、峰值和 GC 观察待本机补证。静态计数和离线网格不替代这些测量。

## 发布闭包与回退

| 层 | 真源 | 精确候选产物 |
| --- | --- | --- |
| 逻辑三包 | `tools/asloader-modules.json`、类源码、生成的项目 roots/excludes | `scripts/asLoader.swf`、`scripts/asLoaderShared.swf`、`scripts/asLoaderLogic.swf`，作为同一套产物发布并核归属 |
| 主角四态 | `flashswf/arts/things0/things0.xfl` + 维护中的四上身/下身源，经 `build-persistent-assets.py` 派生 CFN107 符号 | `flashswf/arts/things0.swf` |
| Cowboy holder 与作者基准 | `flashswf/arts/new/素材库-牛仔支线/素材库-牛仔支线.xfl` 内局部 `主角模板牛仔/长枪`、`动作/长枪动作模板` 和两条空 guide，由现役 Cowboy 生成链维护 | `flashswf/arts/new/素材库-牛仔支线.swf`，精确目标以原生 PublishSettings/compile receipt 校对 |
| Host | SessionInputAuthority / WorldCompositionSurface / WorldPointerMapper 与拓扑登记 | Launcher 候选本地构建；独立于 SWF，不执行 runtime/Steam promotion |
| Native 测试宿主 | 复用现役 Cf6ActorAppearanceNativeHost 生成配方，由当前真源派生到 `tmp-cfn107-gun-pose-host` + tracked focused template | 隔离 TestLoader/宿主测试产物，非正式游戏包 |

`things.swf` 是测试与游戏装备 RSL 的现役依赖，本轮没有编辑其源；`things1` 没有命中生产修改，不要求凭猜测全量重编。已实读冻结 `things-new.fla` ZIP 的 `LIBRARY/素材库-牛仔支线.xml`：它以 `linkageImportForRS=true` 导入上述 Cowboy SWF，同名 anchor、URL 均未改变；主工程再 RSL 导入 `things-new.swf`。因此 things-new 是必须运行读回覆盖的间接消费者，本轮无须重编；不是因为未查到而排除。源 ZIP/member 指纹在资产清单中记录。

美术派生图标/装扮不重烘焙，因为未改物品几何源；角色在运行时从现役装备资源取 skin。新增四个候选导出的 `asset_source_map.xml` 归属由同一生成器维护，运行依赖照常。若原生 readback 发现其他 RSL 静态拷贝闭包差异，先回填精确消费者再补编，不能宣布只编 main 足够。

回退顺序：关闭 `__persistentGunPilot` / 鼠标实验开关，确认原动作和自动目镜；候选逻辑与 Cowboy 新 holder 必须同套回退，不能混装新 canonical gate 和旧 raw holder；Host 和三包均恢复上一套已验证产物。旧共享符号与旧方向帧本轮保留，不存在必须恢复被删除唯一资产的问题。最终关闭条件见 NATIVE_HANDOFF。
