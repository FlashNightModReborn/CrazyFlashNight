# #538 前景资产、原层语义与本机复测

冻结基线：`bb9f497808c444c57f08a61e6edd1de32019e3b8`，2026-12-22。本文记录源码与资产字节审计，不代表 Windows、CS6、WGC 或 GPU 实测通过。

## 裁决

**已有三处可选演出继续沿原生合成器接入；五份 CF6 固定遮挡继续由 Flash 绘制。** 本轮将吊灯和电梯前框的单一 SVG 母版纳入批量派生，产生独立准备图与十处现役使用者清单。准备图不进入运行图集、不隐藏原 MovieClip、不改变机关加载计数。普通 WorldY 栅栏也不迁到 WGC 后叠层。

这条边界来自现役显示次序：`gameworld.效果` 内的旧层不等于整个 WGC 图像的最上层；像素被拍扁后，后叠图元不能恢复它与其他保留 Flash 子项之间的前后关系。源时间轴只有一帧，也不能证明它是可丢弃的装饰。

| 职责 | 本轮处理 | 依据 |
| --- | --- | --- |
| 关卡与书籍定义、稳定背景 URL | 复用 | 沿 `BasicInformation`、现役书籍生成链与既有房间身份；不复制第二套地图目录。 |
| 原生相机、逻辑时钟、完整帧身份、灯光 | 复用 | 已有投影和精确帧历史；本轮没有固定旧层接管，因此不扩展帧协议。 |
| 普通地图逐图硬编码准入 | 移出源码 | 资源、模板、房间映射分开声明，完整背景 URL 仍 exact 匹配。 |
| 图集矢量母版 | 从生成器代码移到可编辑资源 | 生成器只派生和校验；下张支持的普通图只改资源与配置。 |
| 批量派生、使用者核对、缺失/漂移/脏派生检查 | 新增 | 由冻结输入与声明产生可重放报告，不能用文档清单代替实际资源读取。 |
| 专用乐手、BGM、Boss 或机关编排 | 暂留原模板/业务 owner | 新静态图不因此需要复制业务代码。 |
| A03/A04/A05 固定吊灯 | 保留 Flash，派生准备件 | 原层位于效果子树，未证明后叠像素顺序与原来等价。 |
| A10/A13 前框、窗口遮罩、双 tile 滚动 | 保留 Flash，派生前框准备件 | 前框、cabin 与滚动窗口共同决定可见区；不能单独移走其中一个遮挡。 |
| WorldY 栅栏、交互、人物遮罩、灯光 anchor | 保留原 owner | 需要与人物交错、生命周期或父链语义，固定原生层不能承接。 |

## 1. 十处引用、五份 SWF、两组内容

实际使用者由两个运行文件扫描，配置须逐项对照 `maps[].mechanism.layers[]`，不能只核对文件存在：

- [cf6-sting.runtime.json](../data/stages/books/cf6-sting.runtime.json)：`id=cf6-sting`，`routeId=historical`。
- [cf6-type61.runtime.json](../data/stages/books/cf6-type61.runtime.json)：`id=cf6-sting`，`routeId=type61`。文件名不是运行时 book id。

| 内容组 | 地图 | 两路线引用 | 准备件唯一编辑源 |
| --- | --- | ---: | --- |
| 吊灯 | A03、A04、A05 | 6 | [A03 foreground-1727.svg](../flashswf/arts/new/Codex素材源稿/CF6地图/A03-R1/cf6-stage3-redraw-r1/parts/foreground-1727.svg) |
| 电梯前框 | A10、A13 | 4 | [A10 foreground-1884.svg](../flashswf/arts/new/Codex素材源稿/CF6地图/A10-R2/cf6-stage10-redraw-r2/parts/foreground-1884.svg) |

`source.json` 中的 `retained` 明确列出十处使用者与保留理由。A04/A05 使用同一个吊灯 asset id，无新增 AS2、C#、C++ 或生成器分支。A10/A13 同样共用前框准备件，但仍逐个保留现役 SWF 身份。原 XFL、原 SWF 和其他房间原稿不删除、不覆盖；准备件的编辑源只有上述两份 SVG。

以下是实际读取的 SWF 字节；`去 Metadata` 只用于只读内容归组，没有回写 SWF。规范化方法为解压 CWS body，保留 RECT、帧率/帧数与全部原始 tag 字节，仅排除顶层 tag 77（Metadata），对结果做 SHA-256。

| SWF | 字节数 | 原始 SHA-256 | 内容组 |
| --- | ---: | --- | --- |
| CF6_A03_foreground.swf | 4,567 | `671894bd4d52b78ee8e29023e056f3a788a73a63134f53d4d3893dee91b6e39f` | 吊灯 |
| CF6_A04_foreground.swf | 4,556 | `0a2e36ca59c285eacd7388ea7a1b0e450456e3f79942c84d58614eda58de9fe6` | 吊灯 |
| CF6_A05_foreground.swf | 4,556 | `b23fb749cc9124c0b4fea54d1ab9b06f70579fa9cdddabba0f11376caf137a2b` | 吊灯 |
| CF6_A10_foreground.swf | 1,743,625 | `613beb43641d70ab2875dcfc4cbb25a9b833ab75a5a97e623da37e9cf0f59ca5` | 电梯前框 |
| CF6_A13_foreground.swf | 1,743,625 | `6f3033d8d67c82a1d4a830f0f3f8135856f60449832733e5104dbdfe364f2056` | 电梯前框 |

两组规范化 body SHA-256：

- 吊灯：`ecf41e3d7c992eec54a1ce9c496a29362fac86ca3fee80c465de40a28402947e`。
- 电梯前框：`fb03f021f1c04e6aac8320af8d3a0b65ef1d675744c0beb115fa9ccb6833dda5`。

五份均为 SWF 15，主时间轴 1 帧，各自 12 个 DefineSprite 也均为 1 帧；主 DoAction 为 2 字节的 `stop/end`。A10/A13 各包含一个 DefineBitsLossless2，SVG 中也各有一个内嵌 image，不能称为纯矢量。归组证明内容复用，不证明像素顺序可迁移。

## 2. 坐标、倍率与已有差异

| 参数 | A03/A04/A05 | A10/A13 |
| --- | --- | --- |
| SVG viewBox | `[111,0.55,1211.95,178.75]` | `[-240,-194,480,388]` |
| XFL 根实例平移 | `[-111,-0.55]` | `[240,194]` |
| XFL 逻辑画布 | `1212×179` | `480×388` |
| 现役 holder 世界坐标 | `[189.44,0.9387]` | `[103.168,11.008]` |
| `assetScale` | `128/75` | `128/75` |
| 运行配置视觉宽高 | `2068.3947×305.0667` | `819.2×662.1867` |
| parent | `gameworld.效果` | `gameworld.效果` |

世界坐标计算为 `holder + assetScale × (sourcePoint − viewBoxOrigin)`。PNG 派生裁掉 viewBox 原点后，左上角已经是局部零点；不要重复减原点，也不要把像素密度再乘入世界坐标。准备件 `pixelsPerUnit=3` 只控制导出采样；原层运行倍率继续为 `128/75`。

`map-input.json` 为吊灯保留了历史源 `cameraParallax=1.2`，但当前 `Cf6MapMechanism` 对 `foreground` 只用世界父容器，没有应用该值。本轮不将历史源参数自动变成新现役行为。

SVG 派生图也不能直接作为“现役 SWF 像素等价图”。[原生矢量转换说明](../tools/cf6-map-runtime/native-vector/README.md)记录了吊灯描边渐变的局部近似。新准备件是同一可编辑来源的确定性栅格，是否与 Flash 实际输出足够一致，须按本节的正确坐标做原生截图对照。

### 电梯窗口

两图现役 `elevator-scroll` holder 为 `[-85.3333,-102.4]`，clip 为 `[85.3333,102.4,1024,597.3333]`，合成后的世界窗口约为 `[0,0,1024,597.3333]`。`loopHeight=924.928`；两份 tile 的 y 位置分别为 `−offset` 与 `loopHeight−offset`，`offset=(travelFrame % 37) × loopHeight/36`。只有 art 乘资源倍率；holder、clip 与滚动距离已经换算，不再放大一次。

配置中的 `mechanism.kind=exit` 不能用于断言电梯没有编排。[Cf6MapMechanism.createState](../scripts/类定义/org/flashNight/arki/scene/Cf6MapMechanism.as) 仍按 A10/A13 明确选择 elevator，关门、升降、到站与开门由其生命周期处理。此专用业务不属于普通静态前景的接入成本。

## 3. 原层加载、排序、灯光合同

[Cf6MapMechanism](../scripts/类定义/org/flashNight/arki/scene/Cf6MapMechanism.as) 的编辑真源是 [Cf6MapMechanism.as.txt](../tools/cf6-map-runtime/Cf6MapMechanism.as.txt)，不是只改派生 `.as`。

- `loadLayers` 将普通前景建在 `world.效果`；电梯滚动建在 `world.deadbody` 的专属负深度子层。输入 `depth` 是素材源排序，不是 CF7 绝对深度。
- 每个 `loadPart` 增加一次 `pending`。只有当前世界/会话、未 ready、未 failed 的完成回包才能减一次；电梯两份 tile 各有自己的 load receipt 和 mask。跳过原加载必须同时重新证明加载计数与幕布/出口逻辑，本轮没有这样做。
- 失败与超时关闭出口并释放本机制的暂停责任，仍允许撤退。teardown 拆监听，只清理本 owner 的层；旧世界迟到回包不能删同路径的新世界。新增可选纹理失败不应触及这些路径。
- 源层只有一帧，并不意味着允许把 holder 设成不可见、把整层搬到绝对顶层或改掉父容器。

[SceneManager](../scripts/类定义/org/flashNight/arki/scene/SceneManager.as) 的世界直接子级默认 `WorldY`；显式 SortY、SortYOffset、声明 offset、Z 轴坐标及 `_y` 有明确选择次序。固定 Foreground 也有其深度段，不等于所有 retained Flash 像素之上。

[SceneLightBridge](../scripts/类定义/org/flashNight/arki/render/SceneLightBridge.as) 以 clip token 绑定 anchor，只累计 anchor 到 gameworld 以下的矩阵。相机不应进入固定世界光源坐标。默认 `FollowVisibility=true` 会检查整条父链，任一 `_visible=false` 或 `_alpha<=0` 都令该绑定灯的 strength 为零，曲线还读取源 root 的 `_currentframe`。

本次五个 CF6 foreground layer 配置没有 LightKey/AttachTo 字段；不能据泛型风险声称这批吊灯已经绑定真实灯光。保留原层的决定同时避免改变现在或其他实例的 anchor、可见性和时序。将来接管灯具须逐件证明，不能仅保留名称。

只把 `retained-flash` 改成 `optional-decoration` 不构成接管：它至多增加一份原生绘制，既没有原层交接，也没有排序等价的证据。当前工具拒绝 retained asset 被 static profile 引用；未来接管仍须先完成同层或重排证明、失败回退设计与 CS6 实机对照。

## 4. 普通地图反例：同一栅栏，两种深度语义

[靶场的“高一点的障碍”](../flashswf/levels/地图-靶场/LIBRARY/sprite/高一点的障碍.xml) 首帧声明 `WorldY(offset=0,priority=1)`，第二帧设 `Z轴坐标=this._y`。其两个 `素材/栅栏` 子实例位于 `[-53,-33]`、`[32.3,67.2]`，局部倍率约 0.9978943；[靶场主元件](../flashswf/levels/地图-靶场/LIBRARY/地图-靶场.xml) 将这个障碍放在世界 `[1629.2,669.15]`。

相同 `素材/栅栏` 同时出现在[背景元件](../flashswf/levels/地图-靶场/LIBRARY/背景.xml)，其显示跟随背景烘焙；这些实例不因此获得 WorldY 语义。由此分别裁决：

| 对象 | 裁决 | 需要保留的语义 |
| --- | --- | --- |
| 世界直接子级“高一点的障碍”中的栅栏 | 排除原生固定层迁移 | 玩家可处在排序点前后，整个障碍参加 WorldY。 |
| 背景元件中的栅栏 | 留在既有背景 | 画内近景属于底图内容，不能凭素材名字从背景中拆出来后置。 |

这是普通场景的真实源结构反例，未冒充实机行走遮挡录像，也未扩大成所有战斗关卡的普查结论。

### 原始 92 式地图的具体入口

工单所指原入口是 [92式装甲副本.xml](../data/stages/副本任务/92式装甲副本.xml)，共有四个 SubStage，均没有 `Foreground` 声明。原背景依次为下表四项；它们与深入禁区使用的 `deep-zone/gk24_dz_4_BG.swf` 是不同完整资源身份。本轮 catalog 中也没有 92 式的房间映射，不能因为名称都含 gk24 而启用 overpass。

该 XML 的冻结 Git blob 为 `000911dc99bba4de1b903fd147e8bea78a9d0f92`，字节 SHA-256 为 `32bde920aee797e724a48cc7533d8349f6bceb06c9e2d7a01e2249c0d18f93d1`；本轮保留字节一致。背景二进制只核对冻结树的 blob 身份与最终变更范围，不在此冒称已执行像素回归。

| 子关 | 原背景（位于 flashswf/backgrounds/） | 冻结 Git blob |
| --- | --- | --- |
| 0 | `gk24_2_BG.swf` | `eaa1e73eb93e8e65699552bbc1803adee7b7f131` |
| 1 | `gk24_3_BG.swf` | `786f71ab25866e50ef1106e9c309c7f0584f7c84` |
| 2 | `禁区大钻头入口_BG.swf` | `d1205693d263882b4e147aa7796cd1c08e705100` |
| 3 | `92副本内部.swf` | `f6f129c7ac8860cc54a40233331e6177afe21fe1` |

源码级防回归结论为“原定义与四个背景未改、没有新配置命中”；真实入场、转场和原画面仍在本机验收范围。

## 5. 本机复测与停止条件

本轮云端可执行结果见[工具入口](../tools/map-foreground/README.md)及生成的迁移清单。以下项目保留为本机待验，不能用离线通过代签。

### 已有三样板与身份负例

1. 用任务分支配套 asLoader 三包与 Host/native 隔离候选，按仓库编译锁和 `automation/dev.ps1 -BuildOnly` 流程操作。不得直拷 candidate 为正式 runtime，不接触真实玩家档；使用既有允许的隔离测试槽。
2. 摇滚公园子关 4、堕落城的骚动子关 0 共用 `flashswf/backgrounds/gk15_5_BG.swf`，确认各自选择 concert/riot；深入禁区子关 3 选择 overpass。原始 92 式地图与未配置关卡继续无新增演出。
3. 对照暂停/恢复、开波前、无弹、通关、转场、重入同房与切换他房。已有演出动作应遵守逻辑时钟；装饰缺少完整帧身份时按现有合同抑制，旧场景不残留。
4. 只在隔离内容副本中模拟缺 catalog、缺 atlas、损坏图片、未知 profile、错误 stage/room/URL；可选装饰应拒绝或停用，CF6 原层仍可见且其 pending/出口不受影响。以 `CF7_FOREGROUND_OFF=1` 启动时应只关闭原生可选层。
5. 执行现有 SceneLightBridge 原生 focused suite；对绑定灯分别验证有效 token、错误 token、父级 hidden/alpha=0、可见性恢复、镜像/倍率与场景拆除。检查坏 anchor 只影响其绑定灯，其他灯仍更新。本轮没有新增一套光源坐标。

### 旧层收益比较

固定同一设备、窗口尺寸、画质、战斗状态和采集方式。先记录目标机与阈值，再做重复采样，不以 Present FPS 代替 Flash 源帧。候选必须分别记录实际路径、源码身份和内容闭包。

| 对照 | 做法与用途 | 本轮状态 |
| --- | --- | --- |
| A 原版 | 原 SWF、原父容器、原深度、原加载流程 | 原字节保留；新候选实机待验。 |
| B-cache 同层缓存 | 隔离夹具仅缓存实际 art，保留 holder、深度和灯光 anchor | 本机测量项；不自动进入生产。 |
| B-bake 同层位图 | 在同父容器/深度对照原 Flash 输出的位图；按真实注册矩阵还原 | 准备 SVG 图可用于素材对照，不能直接冒充 SWF 像素等价。 |
| C 原生固定层 | 必须先解决原像素顺序与接管/失帧回退，再建立候选 | 本轮明确排除，不能用已有可选演出的 GPU 时间充当此项结果。 |
| NONE 无前景 | 仅在隔离夹具移除该显示负担，保持业务、相机和战斗样本可比 | 用作收益上限；不作为生产行为。 |

优先 A03，A04/A05验证共享源与不同入场位置；A10/A13对照 37 个滚动位置、窗口四边、暂停、进出站、角色跳跃和遮挡。若 NONE 收益落在重复噪声内，或 B 已满足预算，保留现役实现即可，不为这批素材扩展刚性帧协议。

记录 Flash CPU/源帧分位数、WGC与GPU计量域、显存峰值、加载耗时和缺帧连续长度；报错、缺测与零成本分开。实机验收不满足时回退候选内容与配置，原 SWF、XFL、机关代码和真实存档均不需要改动。

## 验证范围

- 已读取并按 Git blob 身份校验五份 SWF、五份 SVG、五份 XFL DOMDocument、普通栅栏的相关 XML，以及现役源代码/路由配置。
- XFL 检查范围为根时间轴注册矩阵与已选普通场景结构；未声称重新下载和审核全部 XFL library 闭包。
- 确定性 PNG/清单与负例检查由现役工具输出；机器报告不等于 Flash 像素、加载窗口或 GPU 行为通过。
- 未编译 SWF，未运行 Windows/CS6/WGC，未发布 runtime。源码、候选构建、实机运行与人类遮挡/观感验收分别签收。
