# 战斗表现派生资源

## 弹体、特效与施放光

`light_profiles.xml` 是手写的光照配置。已有弹体登记点按实际资源名匹配 `projectile`，特效按效果名匹配 `effect`。两者取相同预设可写 `asset`。例如已有 `普通火箭弹` 预设，要让使用「火箭弹」资源的 RPG 与 M3 在飞行中跟随发光，在 `Bindings` 内增加一行，重启游戏会话即可验看。

RPG 与 M3 使用的精确弹体名是「火箭弹」，其 projectile 绑定复用「普通火箭弹」的橙色、155 半径和 1.2 能量。只想撤回这一项时可移除该绑定后重启。

```xml
<Binding kind="projectile" key="火箭弹" profile="普通火箭弹" />
```

`Profile` 的 `radius` 是世界像素，`energy` 是光照强度，`color` 写成 `#RRGGBB`。`forwardOffset` 沿行进方向，`offsetY` 沿世界 Y 轴。已有 `stageFrame` 的素材按影片剪辑本身的帧切阶段，配套填写 `stageRadius`、`stageEnergy`、`stageOffsetY`。普通弹体随真实实例清除并有 180 个游戏 tick 的安全寿命。爆炸依据素材帧结束和淡出。`pulse` 的 `totalFrames` 表示一次业务触发后的续租时间，暂停冻结。

Lady 冰喷等透明判定保留原弹种，由施放者传 `lightBinding`、`lightCastId`、`lightSourceSlot`、`lightFacing`。`area` 的主副点可通过 `nearFraction`、`farFraction` 镜像调整，`minSpan` 决定何时分成两灯。同一角色、施放、绑定与槽位可续租。实际登记上限为 48，最终提交上限为 16。火凤业务曲线按 XML 的半径和强度作倍率运算。新增触发时机在相应动作或效果的实际发生处接线。

`scripts/run-dynamic-light-profiles-tests.ps1` 验证 Flash 实际发射、素材阶段、脉冲与坏输入。`tools/combat-fx-assets/verify_light_authoring.py` 用安装的 Flash Player 20 重放同一个测试 SWF，并核对仅变更 XML 后的对照。接线改变需要重新发布 asLoader 或对应美术 SWF。

`bullet_styles.v2.json` 与 `bullets-atlas.v2.png` 由 `tools/combat-bullet-visuals/build.py` 从
原版子弹库、雾人整合特效的 XFL 真源和已发布 SWF 确定性派生。已部署的旧 Host 仍从 v1 目录及旧图集加载。

```powershell
python tools/combat-bullet-visuals/build.py
python tools/combat-bullet-visuals/build.py --check
```

前两个样式仍是 `普通子弹` 与 `加强普通子弹`。它们分别与
`单元体-普通子弹`、`单元体-加强普通子弹` 共享一个视觉母版；六个枪式联弹
前缀只复用母版，不继承普通子弹的碰撞或伤害规则。普通单元体此前在 Y 方向
偏移 18 twip（0.9 像素），现已在 XFL 真源对齐到普通子弹的注册原点。
加强型基底的黄色 GlowFilter 参数由真源读取。穿刺、次级穿刺、无壳穿刺新增六个
`kind:sprite` 样式：单弹与联弹单元分开保留各自的注册点、tint 和 glow，不能硬合成同一个三角。
图集保留源帧矩阵与 alpha 裁切偏移，光栅化画布扩展到滤镜外沿；越界、透明碰撞标记漂移或
来源摘要不符时失败。目录字段、静态飞行帧的适用范围、生成依赖与验证见
[子弹资源工具](../../tools/combat-bullet-visuals/README.md)。

`bullet_visual_caps` 校验配套目录与容量，原生是已迁移白名单的显示端。AS2 始终持有碰撞、伤害、随机数和逻辑寿命。F 包 `\x05` 段格式保持
`epoch|frame|normalCount|chainCount|overflow|nativeOwned;style,x,y,rotation,xscale,yscale,alpha;...`，
当前生产端只发普通弹快照（`chainCount=0`、`nativeOwned=1`）；旧逐单元联弹采样与 Flash 显示恢复已退役。
能力中的 `maxOrdinary`/`maxTotal` 必须与当前合同相等。资源或关键通道失败进入统一渲染故障，不能静默回到 AS2。

F `\x08` 联弹组通道为 `1|epoch|sequence|tick` 后的完整 `G` 组集合与有序 `B/D` 出生/删除事件。
六种枪式白名单联弹只走该通道，AS2 提供精确的组位姿/运动步/已抽取的 sin/cos/真实删除身份，C# 展开纯表现坐标。
当前普通快照 1024、联弹预留 15360、合成总上限 16384；AS2 与 Host/原生对应门限同步，不能当作逻辑伤害上限。
预留增长在总量内有界增加；硬上限失败不会新建 AS2 单元 MovieClip。暂停呈现/断连保留必要状态，重授予重新同步；真实场景结束清空旧世界。
出生预期不超过 64 单元的纵向原生组按真实生命周期测量选择直接计算，保留原生显示和组级协议；64 为实际加特林与合成大组已测覆盖上界，更大组保留精确聚合。

墨冰与狱火通过装备进阶的 `pierceVisual` 选择冰冷、烈焰穿刺外观，保留原版穿刺单弹逻辑。
配方、动态样式与 GPU 回放见[穿刺皮肤与动态弹体](../../tools/combat-bullet-visuals/README.md#穿刺皮肤与动态弹体)。

穿刺单弹使用统一 profile 与 `NormalBulletLifecycle` / 碰撞队列，有限预算和实际结算段数不变。
保留 MovieClip 的 `area`、标签及 Flash 帧时钟，尤其保留次级首次实际命中后的间歇碰撞窗口；
对应联弹单元只有显示身份，不继承单发命中回调。

F `\x07` 是十二种射线风格的有序原生表现事件，配对能力缺失不能自动落回 AS2 绘制。路径、命中、有效长度与
生命周期仍由 AS2 提供；Host 处理视觉出生、更新、延迟和暂停，原生绘制光束、程序化风格与喷火束。
参数与版本校验以 `RayVisualFrame` / `RayVisualCatalog` 为准，不能按 latest-wins 丢弃短命射线。
`ray_lights.v1.json` 独立配置五类环境光预设及十二风格默认映射，使用既有锥光/束光和统一十六灯预算。
喷火近身反射与前照只占一个灯位；同 key 尾焰不重复占灯。每武器的 `lightProfile`、能量/宽度倍率、
颜色与退光覆盖由 `lightingVersion=1` 协商后的 `l` 配置记录提供，语义见
[射线桥](../../launcher/docs/ray-visual-bridge.md#射线环境照明)。预设是手写数据，不手改生成子弹图集。
本轮纹理样式、射线与聚合联弹使用配套 ABI 11；八门金锁的完整结构共用一条绘制记录。
源码接口已实现不代表现役正式 runtime 已更新。
施工、机器验证与候选/GPU状态见[本轮记录](../../docs/子弹与全量射线原生迁移-施工-2026-09-28.md)。

`effects.v1.json` 和 `effects-atlas.png` 是弹壳/枪火/命中特效/普通血滴的独立白名单与图集，生成、
脚本适配、资源上限和验证命令见[资源工具](../../tools/combat-fx-assets/README.md)。
Host 校验图集和源 SWF，发送 `combat_fx_caps` v1 目录能力；GPU 纹理就绪后才声明 `native=true`。AS2 使用返回的
样式索引，不另维护启用清单。新增 F `\x06` 段在子弹段之后：

```text
epoch|sequence|gameTick|paused
;s,style,x,y,scaleXPercent,scaleYPercent,groundY,count,seed,0
;m,style,x,y,scaleXPercent,scaleYPercent,rotation,seed,0
;i,style,x,y,scaleXPercent,scaleYPercent,rotation,seed,0
;p,birthId,style,x,y,groundZ,scaleXPercent,seed,gravity
;a,settlementId,drawn
;l,id,kind,x,y,dx,dy,length,halfWidth,energy,r,g,b,nearX,nearY,nearRadius,nearEnergy
```

`s/m/i/p/a` 是有序出生/贴图回执事件，不能按 latest-wins 丢弃中间 F 包；`l` 是本包的完整装备光源快照，未出现的旧 id 立即移除。native 绘制快照可以更新覆盖。
每帧最多 32 个发射事件、独立的 32 个命中事件、64 个普通血滴出生和 64 个回执；每个弹壳事件最多展开 64 颗，
C# 活动上限为 256 弹壳、64 枪火、128 命中特效和独立的 64 血滴，合计 512，与子弹预算分离。游戏 tick 控制物理和帧序列；暂停冻结，
大于 8 tick 的缺口清理旧装饰，不用墙钟无限追赶。

C# 首次触地通过 `combat_fx_events` 提示声音；落稳回传世界位姿，每批至多 8 项。
AS2 每帧最多贴 4 项、队列 64、每图 4096、每 64×64 格 32；源位图最多缓存 32 种。
贴图回执使原生落稳精灵短暂保留并渐隐；缺回执有超时，旧连接/旧场景不能贴入新图。
弹壳和屎花参与世界调色，枪火及火花类自发光；绘制顺序为弹壳→子弹→射线→命中特效→枪火。

`combat_fx_caps.bloodVersion=1` 声明普通血滴协议；`native` 另表示当前可呈现性。
已声明的普通血滴在 `none`、不可用或超预算时可丢弃，不创建 AS2 MC；未声明的旧配对仍走原入口。
`p` 记录只发出生，`gravity` 可省略（缺省 1）；C# 使用独立视觉随机、普通数值累计、15/30/45 tick 早退与 60 tick 硬回收。
落地反馈为 `combat_fx_events.bloodLandings: [[stampId,variant,x,y],...]`，每批至多 8；
`stampId` 在本场景按落地输出顺序递增，与出生 id 分离。AS2 按高水位去重、最多排队 64、每帧处理 4，
复用原第 0 层 `copyPixels` 和 origin 补偿；弹壳仍使用第 2 层变暗 `draw` 与回执。
普通血液允许小幅视觉差异与预算丢弃，不以逐值 AVM1 等价作为生产门；酸血玩法仍由 AS2 持有。
`soundAtBirth=true` 的命中样式在 AS2 原出生调用内，经根播放入口即时发声，保留静音语义；AS2 与 C# 用同一 `seed % variantCount` 选中画面/声音。已准入声音先于纯视觉 32 项队列上限处理，仍受现有 SFX 批次/声道预算约束；none、暂停与无效请求不补播。Host 不回传这些出生声音，避免往返延迟与重复播放。
`variantSounds` 使用音库完整文件名，普通血液 1/3/4 对应实际 `.mp3`，其余为 `.wav`。派生的 20 个原时间轴声音在 `soundAssets` 绑定源库/DefineSound id、相对路径、SHA-256 与体积；单项上限 256 KiB、合计 2 MiB。Host 校验其完整性和当前 SFX pack 的精确注册名。
`combat_fx_events.sounds` 仍是最多 8 个非出生/旧配对目录白名单声音名；过期 generation/epoch 或重复 sequence 不重播，出生声不经此反馈通道。
空手火花保留嵌套平移与 Glow，随机旋转使用独立视觉随机；非单位父倍率仍保留原 MC 路径（`none` 始终消费）。
本批来源、验证及人验边界见[施工记录](../../docs/普通血液与简单特效迁移-2026-10-23.md)。

命中特效只从已审核、不使用返回 MovieClip 的命中入口准入，普通/射线/地图终止、弹道取消
与单位受击仍执行原来的结算逻辑。`EffectSystem.Effect` 第六参数显式传 `true` 才尝试接管；
未传时继续返回旧 MC，避免破坏调用方的后续变换/状态使用。白名单外效果仍走 AS2。

`local_lights.v1.json` 是手写视觉预设：枪火颜色、世界半径、能量和游戏 tick 寿命，以及全局响应上限。
它不改变伤害或夜视选择。C# 从发射事件生成独立的短时光源，最多 16 个；空枪火动画分支仍可发光，
命中特效不自动生成灯。原生把光与精灵作为同一快照提交，在 256×144 RGBA16F 光场内累加，
世界、天气、弹体与受光精灵共享一次纹理采样，按当前视口/镜头对齐。光场约 288 KiB，无阴影/遮挡深度。
局部增亮从未调暗的源纹理做有界曝光响应，保留纹理细节。普通光照的环境 LUT 不压暗或染蓝枪火暖光；
夜视等矩阵模式仍保留其色向。峰值保持两个游戏 tick 后线性衰减，当前预设寿命为 4–6 tick；
叠加响应上限为 0.78，半径外不受影响，纯黑源不会凭空变成不透明光球。
将 `maximumResponse` 设为 0 并重启可做无灯对照；光源同样随游戏 tick 暂停、切场景和断连清理。

`combat_fx_caps.equipmentLights=2` 与 native 就绪共同开启手电/激光；额外 `equipmentRadialLights=1` 开启常驻径向源，旧能力保持兼容。`kind=1` 为软边锥形手电，`kind=2` 为恒宽激光，方向必须单位化，长度 1–1024、半宽 0.5–512。`kind=0` 的 `length` 表示半径 1–320，方向、半宽和近身尾均须为 0。能量 0–2、RGB 为 0–1；重复 id、非法数值或超量使整包拒绝。Host 仍接受最多 64 条来源记录，AS2 自身先把至多 256 个原始贡献归并/裁剪到最多 16 条实际灯记录，玩家优先、同级保留迟滞。Host 保留仍存活的 id，空位按 id 填入，枪火只用余量；新枪火不会驱逐常驻灯。

身体静态贡献在穿戴时注册、卸载时注销，不设逐件逐帧任务；集中快照验证所有权并更新角色位置，传输重连保留仍有效的身体绑定。动态兵器/手电/激光失去续报超过 2 个游戏 tick 时停止投影；Host 沿用大于 8 tick 的断流清理。暂停冻结计时，可见性/死亡/失效身份仍清除对应投影。

静态身体来源在同一次遍历中完成校验和收集；角色公共检查与镜头参数每包共享，单一来源槽位不再重复进入归属调用链。组成员资格变化使合并参数失效，径向记录缓存固定字段，位置或刀光合并结果变化时更新。缓存不跨越身份或换装检查：同一 tick 内替换物品、同长度原位修改插件、隐藏和死亡仍即时生效；本优化不降低采样频率或实际灯预算。

装备径向光采用 Host 从 `local_lights.v1.json` 普通「枪火」发送的强度，标定同角色身体/兵器组合峰值，包含刀光脉冲；异色分灯按当前点光 `(1-r²)²` 衰减的上界约束重叠，仍用原有 kind=0 记录。径向输出色向白色混合 20% 以提升材质辨识，手电/激光和枪火参数保持。该上限不限制其他角色或枪火的独立贡献，场景总响应仍由 `maximumResponse` 控制；这次调整不新增 shader pass 或光源记录。

CPU/GPU 灯记录为 16 个 float：`x,y,length,energy,r,g,b,kind,dx,dy,halfWidth,0,nearX,nearY,nearRadius,nearEnergy`（点光 `kind=0`）。最后四项仅手电可非零，坐标范围 ±1e6、半径 0–320、能量 0–2；半径与能量须同为正或同为 0，无近身光时末四项全 0。Host 兼容旧 13 字段 wire，其近身光为零。

常驻径向记录复用现有 native kind=0；生命周期由完整装备快照持有，不经枪火出生事件续命，也不按枪火寿命衰减。全部局部灯仍在同一次 `Draw(lightCount*6)` 中绘制；合并减少来源检查、记录和光场覆盖，不意味着减少了同数量的 drawcall。

定向光按视口与镜头投影，并对低分辨率光场的细束边缘抗锯齿。手电近身光使用连续的径向高斯衰减，前照从近身亮区展开、逐渐归到枪口轴线，并沿纵向持续衰减；没有近身光时仍从枪口出光。一个 quad 覆盖两形并集，两区域以 `A+B-A*B/peak` 有界平滑融合，消除等亮核心与最大值拼接轮廓；整盏灯同进同出并只占一个名额。激光横向使用窄高斯柔光，束首短渐入、末段长渐隐，以保留 AS2 细红束的识别度。它照亮束带覆盖的材质像素，不选择敌人、不做目标全身高亮；当前无墙体遮挡或穿透判定。AS2 保留原有光束显示与生命周期，插件的防御玩法也由 AS2 独立控制，配置见[装备函数合同](../../scripts/逻辑/装备函数/README.md#skill-interaction)。

未支持或能力未就绪时，新实例走旧 AS2 路径；已接管的装饰在超限/断连时可以丢弃，
不会转成玩法对象或补播发射事件。AS2 的 `VisualRandom` 与 C# 事件 RNG 均独立于战斗 RNG。
源码、资源导出、夹具或候选不能单独证明净性能收益与游戏内观感。
正式列车的 `combat-fx-assets-current` 检查图集、源闭包、动画适配和光源预设；
`combat-bullet-assets-current` 检查子弹目录和纹理图集。检查仅需 Python 标准库。
完整重新导出另需已安装的 Java/FFDec 与 Pillow。

## 屏幕震动表驱动配置

`screen_shake.v1.json` 是屏幕震动的单一数据真源，集中定义：

- `maxTotalOffsetStagePx`：多震叠加时的舞台像素总位移向量上限（0–64）。
- `profiles`：1–16 个连续编号的震动档位（`id`、`name`、`priority`、`amplitude`、`ticks`、`frequency`、`radius`；`radius=0` 表示全屏无衰减震动）。
- `bindings.bullets` / `bindings.effects`：按子弹基础素材名（`baseAsset`）和特效名（`EffectSystem.Effect`）映射到档位名称；`bindings.exemptBullets` 显式登记经审视不触发出生震屏的爆炸类素材（如延迟阶段触发的 `量子爆弹` 或纯视觉子元件）。

Host 在启动时加载并校验 `screen_shake.v1.json`（记录 SHA-256），将档位曲线一次性下发给原生 `FlashCompositorNative.dll`（取代 C++ 写死参数，旧 DLL / 缺省配置仍保留内置默认兜底），并将 `shakeConfig`（档位上限、优先级、全屏档位、尾帧长度以及 `bullets`/`effects` 字典）随 `combat_fx_caps` 下发给 AS2。后续增删手雷/爆炸绑定或调优手感曲线只需修改 `screen_shake.v1.json` 并重启游戏，无需重编 C++ DLL 或 `asLoader`。修改后可运行：

```powershell
python tools/combat-fx-assets/verify_screen_shake.py --strict-coverage
```
