# #545 存量前景：复杂层语义与接管裁决

核对基线：`f636aa1d0af6e479d1ec9a8786e75f72ff9eb2e3`，2026-12-22。父议题 #470，承接 #538，交付目标分支为 `integration/470-foreground-542`。

本文记录固定基线的源码、XFL/FLA 和配置证据，以及可以执行的候选边界。云端静态成立、候选源码、CS6 编译、Windows/WGC 实机和人工画面验收分别记账。文中的本机检查均是待执行项，不能据本文增加“已接管”数量。

核查时发现冻结基线的 Cf6MapMechanism 工具模板落后于现役生产 `.as`，缺少部分房间准入和 arrival lease 治理代码。以下机关裁决以生产文件为真值；本轮同步模板，不允许借重新生成回退这些已有行为。

## 1. 裁决与可实施范围

**固定前景首批采用保持原实例、原父链和原深度的同层缓存候选；A10/A13、WorldY、交互提示和真实灯光锚点继续保留原显示。** 原生可选装饰通道及其四个现役绑定维持既有合同。

| 对象 | 本轮处理 | 直接依据 |
| --- | --- | --- |
| CF6 A03/A04/A05 吊灯，两条路线六个消费者 | 默认关闭的同层缓存候选；先 A03，再配置复用 A04/A05 | 纯矢量静态内容组已识别，现役 art 的父链和加载票据可保留；缓存的真实收益仍待本机 |
| 军阀基地门旁四个 `Foreground` 沙袋堆 | 复用同一候选机制，逐实例配置 | 真源显式声明 `Foreground`，同一纯矢量闭包，没有新增运行时分支的必要 |
| 同图两个 `WorldY` 沙袋堆 | 必须拒绝固定层接管 | 同一 `素材/沙袋堆` 内容、不同排序权威；名称和内容 hash 均不能授予接管权限 |
| A10/A13 电梯前框，两路线四个消费者 | 保留；历史混合稿隔离 | 可编辑源包含内嵌位图，且与双 tile、窗口、平台上下站共同定义显示关系 |
| 下水道护栏、角斗场围栏 | 保留 WorldY 语义 | 外部挂件没有显式固定层声明；实际 loader 默认 WorldY；Y 位于可行走区外不能替代语义证明 |
| 医院杂物 1/2 | 保留；混合稿隔离 | 两份 FLA 的实际可达闭包均有 `BitmapFill`，并有滤镜；杂物 1 的排序点还位于现役行走区内 |
| 校园灯光、演唱会灯、昏暗街头灯光 | 保留灯光源实例与时间轴 | `LightKey`/`AttachTo` 是现役消费者；校园灯光有 90 帧补间，不能固化成第一帧 |
| 已烘焙背景内的栅栏、车辆等 | 继续留在背景 | 同素材出现在背景中不表示它是独立运行时前景；拆出后叠会改变遮挡 |
| 门、可点击车辆、人物、提示箭头、CF6 actor-mask | 保留交互/剧情 owner | 显示还承担入口、提示、人物姿态或帧窗口职责，不能作为可丢弃装饰 |

本轮不新增原创美术、不把 PNG 包入 SVG、不覆盖 P0 的 SVG、关卡 XML 或共享图集派生物。混合旧稿可以只读取证，不能因其现存便把它认作新增纯矢量资产。

## 2. 为什么固定 `Foreground` 仍不能整体放到 WGC 之后

[WorldDepthSpace](../scripts/类定义/org/flashNight/gesh/depth/WorldDepthSpace.as) 的现役深度段为：

| 区域 | 深度/范围 | 对本任务的含义 |
| --- | --- | --- |
| WorldY | `4096..874751` | 角色和可交错场景物件由脚点排序 |
| 固定 Foreground | `890000..899999` | 高于 WorldY，仍低于效果等后续 Flash 像素 |
| 效果父容器 | `1048000` | CF6 的 `role=foreground` 在这个子树内部；子树内仍有自己的局部顺序 |
| 尸体印记层 | `1048100` | 仍存在高于效果父容器的 Flash 绘制位置 |

[SceneManager.initGameWorld](../scripts/类定义/org/flashNight/arki/scene/SceneManager.as) 固定这些父层并恢复场景声明；`finalizeDepth` 没有声明时采用 `WorldY`。
[Cf6MapMechanism.loadLayers](../scripts/类定义/org/flashNight/arki/scene/Cf6MapMechanism.as) 使用 `world.效果` 承载前框和吊灯，输入 `spec.depth` 是源素材次序，不能拿它当 CF7 的绝对深度。[工具模板](../tools/cf6-map-runtime/Cf6MapMechanism.as.txt) 必须与这一生产实现同步后再生成。
这也不是仅靠保留深度常量推测的风险：[Sam4ProjectileTrail](../scripts/类定义/org/flashNight/arki/render/Sam4ProjectileTrail.as) 在实际弹体绑定时懒建可见烟迹容器，使用同一 `world.效果.getNextHighestDepth()`，因此可以成为前景 art 之后的局部兄弟。

因此，“固定”只排除了随脚点改变的排序，不代表对象高于所有 Flash 内容。把沙袋或 CF6 吊灯从 Flash 移到 native 后叠，会把原本位于它上方的 Flash 效果、遮挡和提示压到它下面。源文件只有一帧、像素完全相同、图集已加载、捕获帧身份正确，这些条件仍不能修复顺序变化。

可复现的否决样本是军阀四个 Foreground 沙袋与效果父层的交叠：在隔离场景将可见半透明测试标记放到 `world.效果`，使其覆盖沙袋的一部分。原版标记应位于沙袋上方；若将沙袋删去再在 WGC 后叠同一图像，标记与沙袋的颜色组合将相反。这是有源码依据的本机反例方案，**本轮没有声称已录得该画面**。该样本只验证顺序，不用来调整生产美术。

[独立顺序反例测试](../tools/map-foreground/test-retained-order.cjs) 读取上述真实深度、父层和军阀声明，并计算两个 source-over 反例。相同背景上，不透明红色前景与 alpha=0.25 的蓝色效果按原顺序得到 RGBA8 `[191,0,64,255]`，前景后叠得到 `[255,0,0,255]`；alpha=0.5 的红色前景与 alpha=0.75 的绿色效果得到 `[32,191,0,255]` 与 `[128,96,0,255]`。这是共同颜色空间下的代数反证，不是 Flash/WGC 实机像素测量，也不宣称两端颜色精度完全相同。

同一测试还读取四处现役可选绑定、原始 92 式四房间及新手练习场四房间，核对候选集合互斥，并将这 12 条真实背景 URL 输入去类型后的生产 AS2 选择器。Object 夹具保留其他可准入字段，验证完整 URL 的拒绝，以及军阀两项真实 WorldY 声明的拒绝；另有正例控制，防止“选择器一律拒绝”造成假通过。这些普通对象测试没有模拟 AVM1 的真实 MovieClip 复指、显示或渲染。

同层 `cacheAsBitmap` 候选不搬移实例，不引入另一份绘制，也不改变 `_visible`、`_alpha`、加载票据和灯光身份。WGC 仍取得 Flash 已完成排序的整幅图像。代价是缓存是否存在、何时重建及实际减负由 Flash 决定；属性读回为 `true` 只能证明请求被设置，不能证明已节省源帧时间。

## 3. A10/A13：四消费者、混合前框与真实窗口

### 3.1 身份与真源

两个运行配置分别是 [historical](../data/stages/books/cf6-sting.runtime.json) 和 [type61](../data/stages/books/cf6-type61.runtime.json)。两者 `id` 均为 `cf6-sting`，`routeId` 才区分路线。
每条路线都有 A10、A13 两个房间，各自引用前框和独立滚动 SWF。内容组共用不允许合并房间、路线或生命周期身份。

| 路线 | 房间 | 前框 URL | 滚动 URL |
| --- | --- | --- | --- |
| historical | A10 | `flashswf/backgrounds/cf6/CF6_A10_foreground.swf` | `flashswf/backgrounds/cf6/CF6_A10_elevator-scroll.swf` |
| historical | A13 | `flashswf/backgrounds/cf6/CF6_A13_foreground.swf` | `flashswf/backgrounds/cf6/CF6_A13_elevator-scroll.swf` |
| type61 | A10 | `flashswf/backgrounds/cf6/CF6_A10_foreground.swf` | `flashswf/backgrounds/cf6/CF6_A10_elevator-scroll.swf` |
| type61 | A13 | `flashswf/backgrounds/cf6/CF6_A13_foreground.swf` | `flashswf/backgrounds/cf6/CF6_A13_elevator-scroll.swf` |

现有前景目录的准备件母版为 [A10 foreground-1884.svg](../flashswf/arts/new/Codex素材源稿/CF6地图/A10-R2/cf6-stage10-redraw-r2/parts/foreground-1884.svg)，分组和历史 SWF 字节证据见 [#538 审计](issue-538-foreground-asset-audit.md)。
本轮重新读取两个 XFL `DOMDocument.xml`，都真实声明了一张 `DOMBitmapItem`：

- [A10 根文档](../flashswf/backgrounds/cf6/CF6_A10_foreground/DOMDocument.xml)：`intrinsic-e461790d76e4f1a84e7736fb.png`。
- [A13 根文档](../flashswf/backgrounds/cf6/CF6_A13_foreground/DOMDocument.xml)：`intrinsic-83614aa0c319c35d1bff6907.png`。

二者 `frameRight=28800`、`frameBottom=23280`，即位图尺寸 `1440×1164`。XFL 画布为 `480×388`。这组前框不能因轮廓或描边是矢量便标成纯矢量；准备 PNG 同样不能反向升级为编辑真源。完整内容身份由清点工具读取当前输入，不把历史文档 hash 当成当前文件存在性证明。

### 3.2 四条路由共有的坐标合同

| 项目 | 实值 | 不能误作的解释 |
| --- | --- | --- |
| `assetScale` | `128/75` | 只乘 art；不是 holder、clip 再乘一次 |
| 前框 holder | `(103.168, 11.008)` | 原世界位置；不能重复减 SVG viewBox 原点 |
| 前框显示宽高 | `819.2×662.1867` | 不是全屏 `1024×576` |
| SVG viewBox | `[-240,-194,480,388]` | XFL 根平移 `(240,194)` 已做注册点转换 |
| 滚动 holder 配置 | `(-85.3333,-102.4)` | `loadLayers` 还扣除 `deadbody` 的父级位置 |
| 滚动 tile 显示宽高 | `1194.6667×926.6347` | 可见裁剪区不等于整 tile |
| `loopHeight` | `924.928` | 与显示高度相差约 `1.7067`，不能按图高改循环步长 |
| clip | `[85.3333,102.4,1024,597.3333]` | 合成到世界约为 `[0,0,1024,597.3333]`，不是逻辑舞台高度 576 |

`loadLayers` 把滚动 holder 建在 `world.deadbody` 的 `-100+i` 局部深度；前框 holder 建在 `world.效果`。
两份 art 分别位于 holder 的深度 0、1，两个矩形 mask 位于 2、3。mask 的作用对象是对应 art，不是整个世界或前框。

`loadClip` 会替换 target 时间轴并清掉先前设置的 mask。`loaded()` 必须再次调用 `bindLoadedElevatorMask`，核对 target 是当前 holder 的 `art`/`art2`，并确认 mask 仍是同 holder 的 MovieClip。
把“已经在 loadLayers 调用 setMask”当成 mask 始终有效，会漏掉首帧加载后窗口丢失的风险。

滚动位置是原历史离散序列：

```text
offset = (travelFrame % 37) * loopHeight / 36
art.y  = -offset
art2.y = loopHeight - offset
```

必须覆盖 `0..36` 全部位置及 `36→0` 接缝。第 36 位 `art.y=-loopHeight`、`art2.y=0`；下帧回到 `0,loopHeight`。
不能为了后叠静态前框把窗口吞掉、改成单 tile、把循环改为 36 个位置，或在暂停中继续推进纹理位置。

### 3.3 就绪、暂停、进出站与释放

运行配置里的 `mechanism.kind="exit"` 不是最终裁决。`createState` 根据 A10/A13 显式选择 `elevator`。两条路线都执行同一机关和通行生命周期：

1. `beginRoom` 校验当前 book/route/slot/run/world/StageReturnFlow identity，再准备静态背景；背景烘焙凭据与卸载完成观察通过后才初始化图层。
2. 前框一次加载、双 tile 各一次加载，共三个请求。每个 entry 单独递增 `pending`，`loaded` 只为当前 owner、尚未 ready、未 failed 的 entry 减一次；双 tile 的 row 到 `remaining==0` 才 ready。
3. 每张图的 arrive/depart 都有现役 30 帧通行样本。到站从 `(294.4,475.392)` 走到 `(371.2,475.392)`；离站从 `(725.3333,490.6667)` 到 `(793.6,490.6667)`。配置明确标为 CF7 连续上下站适配，不能冒称原作本就有这条轨迹。
4. `loading→closing→moving→stopping→opening→ready` 由机关逻辑推进。`closing/opening` 采用 24 帧边界，`stopping` 采用 30 帧边界；暂停排除本机制自持 lease 后决定是否推进。现役生产还保留 stage intro 阻塞、arrival lease 借用/解绑及 `noteRoomReady`/`noteCombatAdmissionFailed` 的战斗准入通知。人物浮空时先释放本机制的阻塞责任，等待普通落地控制完成。
5. 只有 `moving` 增加 `travelFrame`。机关失败关闭出口、释放本机制暂停并允许撤退。`pending` 超时仍由原有机关失败路径处理；视觉优化失败不能冒充业务 ready。
6. `teardown` 拆所有 loader listener。移除世界子层前核对创建时 owner 与当前 world identity；旧 MovieClip 引用可能别名到同路径新世界，不能用对象引用相等代替独立 token。

首轮候选不改这些步骤。**缺合规纯矢量真源已经足以排除这批前框的新接管，复杂窗口协议不应反过来阻塞吊灯和固定沙袋批次。**

### 3.4 最小下一步与停止条件

本组首先维持 `retain-flash`，原 SWF、XFL、窗口、双 tile 和计数不变。若后续仍有收益需求，先在同一设备用原版和无前框隔离对照估计收益上限，再评估保留原父链的内部缓存；任何新增纯矢量母版必须忠实保留原画、尺寸、原点、比例、颜色和遮挡，不可用本轮任务重画替代。

原生固定层只有在能证明与所有 retained Flash 像素的顺序，以及资源失败/帧失配/恢复时原层显示的精确交接后，才具备继续投资条件。仅复制前框到 atlas、只有 frame identity 校验或只改 `semantics` 均不满足。

停止条件：原版/无前框差值落在重复测量噪声内；同层缓存已满足预算；任一窗口边界、接缝、上/下站、跳跃、暂停、迟到回包或撤退出现差异；混合稿被误报纯矢量。失败时撤回候选配置，保留原层与机关，不修写真实存档。

## 4. 军阀基地：同一资源的四个正例与两个负例

### 4.1 实际入口与真源

[基地房顶列表](../data/stages/基地房顶/__list__.xml) 的 `外交-军阀` 使用 `RootFadeTransitionFrame=地图-军阀基地`、`Address=出生地`；
[地图定义](../data/map/map_definition.json) 的 sceneBinding 锁定 `flashswf/levels/地图-军阀基地.swf` 和 linkage `地图-军阀基地`。
主工程的 [RS import](../CRAZYFLASHER7MercenaryEmpire/LIBRARY/import/外部地图/地图-军阀基地.xml) 指向同一个 SWF。它是外交场景，不应伪造成普通战斗 `SubStage` 才计入真实消费者。

[地图元件](../flashswf/levels/地图-军阀基地/LIBRARY/地图-军阀基地.xml) 首帧显式调用 `登记门旁沙袋深度`。六个实例都是 gameworld 的直接子级；声明在 SceneManager 初始化中被现役深度管理接纳。

| 实例名 | `(tx,ty)` | `a=d` | 声明 | 裁决 |
| --- | --- | ---: | --- | --- |
| 门右沙袋1 | `(843.15,508.6)` | `0.766891479492188` | WorldY | 排除固定接管 |
| 门右沙袋2 | `(816.1,541.6)` | 同上 | Foreground | 同层缓存候选 |
| 门右沙袋3 | `(790.1,578.8)` | 同上 | Foreground | 同层缓存候选 |
| 门左沙袋1 | `(560.75,514.55)` | 同上 | WorldY | 排除固定接管 |
| 门左沙袋2 | `(543.05,555.6)` | 同上 | Foreground | 同层缓存候选 |
| 门左沙袋3 | `(520.05,583.6)` | 同上 | Foreground | 同层缓存候选 |

其余矩阵分量 `b=c=0`。WorldY 的 offset 是 `getBounds(self).yMax * _yscale / 100`，不是文档凭 Y 坐标推定；固定四项 offset 为 0，priority 为 1。

六个实例共享 [素材/沙袋堆](../flashswf/levels/地图-军阀基地/LIBRARY/素材/沙袋堆.xml)，后者包含三个 [素材/沙袋](../flashswf/levels/地图-军阀基地/LIBRARY/素材/沙袋.xml)，局部平移分别为 `(22.7,60.65)`、`(22.7,35.65)`、`(22.7,8.85)`。
本轮完整读取这两个 XML：单帧闭包以原生 DOMShape、渐变和边表达，无 BitmapFill、DOMBitmapInstance、脚本或其他未解引用。这个结论仅针对沙袋闭包，不能扩成整个军阀地图纯矢量。

因此，资源 hash、linkage、相同 libraryItemName 都只能证明“相同美术”，无法证明“相同可迁移语义”。清点、候选选择和负例测试必须精确到场景与实例名，并确认实际的 Foreground 声明。不能给 `素材/沙袋堆` 全局开缓存接管，再声称两个 WorldY 负例也被覆盖。

### 4.2 同图应保留的对象

地图里仍有 `sprite/场景门`、NPC 和可点击越野车。越野车在 `on(release)` 中回基地车库，`rollOver/rollOut` 改提示和时间轴，load 时按基建设施判断可见性；提示箭头也有独立可见性事件。这些不是前景接管候选。地图的 `背景` 实例携带 `exportAsBitmap=true`，内部车辆随背景原链烘焙，不拆为前景。

固定四堆的本机测试须同时让人物穿过两项 WorldY 沙袋排序点、使用两扇场景门并往返重入；以同图负例证明配置没有越权。应让效果标记与四堆交叠验证原层序，再测关闭候选后的属性恢复。任何一个负例被选择，整批拒绝。

## 5. 护栏、医院杂物与灯具的实际语义

下表来自 [stage_environment.xml](../data/environment/stage_environment.xml) 的真实 `Instances`，挂件 URL 都带 `flashswf/backgrounds/elements/` 前缀。该表是七类源文件、八个配置实例；实际可达房间数量由全仓清点输出给出，不把环境项数当房间数。

| 环境 BackgroundURL | 挂件/位置 | 证据与裁决 |
| --- | --- | --- |
| `jdc_2_BG.swf` | 角斗场围栏 `(894,650)` | 无显式固定声明；虽然环境 Ymax=620，仍是默认 WorldY |
| `堕落城下水道过道2.swf` | 下水道过道护栏 `(0,515)` | 无显式固定声明；Ymax=500 只说明配置范围，不能授予固定层语义 |
| `医院取药处.swf` | 医院杂物1 `(0,590)` | Ymax=600，排序点在行走区内；混合位图/滤镜，保留 |
| `医院临时床位.swf` | 医院杂物2 `(200,620)` | Ymax=550，仍不能按 Y 自动升级；混合位图/滤镜，保留 |
| `gk12_1_BG.swf` | 灯光 `(964.05,412.9)`、`(1440,414.85)` | `campus-left/right` 两 anchor，各有 base/breathe 灯；保留 90 帧时间轴 |
| `gk15_5_BG.swf` | 演唱会灯 `(1129.25,456.4)` | `concert-rig` 绑定六项场景灯，源有滤镜；不可当普通可选装饰替换 |
| `堕落城昏暗街道_BG.swf` | 昏暗街头灯光 `(1080.35,373.2)` | `dim-street-rig` 绑定四项场景灯，源有模糊/颜色滤镜；保留 |

### 5.1 FLA 内实际可达闭包

七份 FLA 都以 ZIP local-file header 顺序可读；本次读取逐 entry 校验压缩方法、展开尺寸与 CRC32，停在中央目录签名。
Python 标准 `zipfile.ZipFile` 对这些旧 CS6 文件出现 `Bad magic number for central directory`，因此不能把异常当作“无内容”“无位图”或跳过后仍宣称全量通过。只读兼容扫描也不修写 FLA。
空 `MobileSettings.xml` 是设置文件，不是可达美术 XML；它的空内容不掩盖任何 LIBRARY XML 的解析失败。

| FLA | 从 DOMDocument 可达 XML 数 | 主要闭包事实 |
| --- | ---: | --- |
| 下水道过道护栏 | 3 | 单帧，无脚本、位图、滤镜；root group 自有 0.75 倍变换，内部栏杆还有矩阵，不能丢掉嵌套矩阵 |
| 角斗场围栏 | 12 | 单帧，无脚本、位图、滤镜；多层重复符号实例仍要保持各自矩阵和源顺序 |
| 医院杂物1 | 7 | `DOMDocument → 元件 2 → 摆设/容器/箱子堆-1` 可达 BitmapFill；有 DropShadow/AdjustColor |
| 医院杂物2 | 13 | `DOMDocument → 元件 1` 直接可达 BitmapFill；有 DropShadow |
| 灯光 | 3 | root keyframe 0/38/65，duration 38/27/25，总 90 帧；alpha 补间；Blur 49、quality 3 |
| 演唱会灯 | 4 | 单帧；内部多个 AdjustColor 与 Blur 30，源闭包有真实滤镜效果 |
| 昏暗街头灯光 | 3 | 单帧；root Blur 18，内部 Blur 10/30 与 AdjustColor |

两份医院稿的 bitmapPath 都是 `位图&纹理/bitmap252.png`，这是根实例可达的依赖，不是未使用库素材。医院稿中的暗化、阴影和颜色处理不能在“转 SVG”时静默丢弃。没有合规真源前保留原层。

### 5.2 灯光可见性与帧历史

[SceneLightBridge](../scripts/类定义/org/flashNight/arki/render/SceneLightBridge.as) 的 anchor 用独立 token 区分实例，父链矩阵只累计到 gameworld；默认可见性跟随检查 `_visible` 与 `_alpha`，FrameCurve 读取源 `_currentframe`。
校园配置的 breathe 曲线为 `1:0,39:1,66:0,90:0`，与源时间轴相位相关。隐藏父容器会改变光强；删除源或永久停第一帧会改变曲线。保留同名空壳不足以证明原行为。

相对地，CF6 A03/A04/A05 吊灯的当前 foreground spec 没有 LightKey/AttachTo。不能把“所有灯具都可能是 anchor”的泛型风险写成这六条真实绑定；清点应分别报告“无该声明”和“实际有灯光消费者”。

后续若优化灯具，先分别测滤镜成本、原生实时光成本和 Flash 源帧成本；在现有时钟/anchor 合同内证明等价后再拆静态图元。`cacheAsBitmap` 对带滤镜的 MovieClip 也未必新增节省，不能按文件大小直接判断收益。

## 6. 同层缓存候选的验收边界

本轮采用的同层缓存只申请 Flash 自身的绘制缓存。原图不会被隐藏、卸载或从显示列表移除；缓存建立失败时 Flash 继续负责原实例绘制。它是可执行的减负候选，**不是原生迁移完成**。

配置准入与实际加载身份也须分开：候选校验器可检查 CF6 文件的归一化 SWF hash；军阀沙袋记录的是两份 XFL 可达闭包和地图声明源码，不据此假称已验证现役地图 SWF 对应这一轮源稿。运行时按实际 owner、实例、单帧状态和矩阵准入，不计算加载内容的文件 hash。后续本机证据必须绑定实际军阀 SWF 的完整路径与 full-file hash，或从同一冻结源使用 CS6 重新编译并锁定新产物，再做入场与画面验证；源码通过不能证明任意同路径替换的二进制仍为同一资源。

异步配置回调使用独立工厂形参承接 request token，符合 [AS2 反幻觉约束](../agentsDoc/as2-anti-hallucination.md) 中已知 Register 局部捕获故障的规避模式；仍须在真实编译产物上做迟到、乱序与关闭后回包验证。Node 的普通闭包不会复现该编译器问题。

默认关闭的每帧路径只增加开关与 `hasWork` 的短路检查，不启动 JSON 请求、候选扫描或新计时器，不能笼统称为零指令成本。退场 hook 在普通 world/session 身份对象上封存本模块的退休标记，即使配置尚未返回，也拒绝旧身份的迟到回包或重新准入；这不依赖已删除 MovieClip 的引用。暂停时，[ServerManager](../scripts/类定义/org/flashNight/neur/Server/ServerManager.as) 仍发布 `frameUpdate`；[现役帧更新订阅](../scripts/通信/通信_fs_帧计时器.as) 将 `SceneManager.update()` 放在 `gameFrameAdvanced` 条件之外，因此关闭开关后的恢复仍能在下一次 Flash 帧更新执行。候选不改暂停 lease，也不推进业务动画。

| 边界 | 必须维持的行为 | 能证明什么 |
| --- | --- | --- |
| 资源失败/未 ready | 不设置目标缓存，原失败链继续；不能改 `pending` 或出口 | 源码/合同检查可验证选择与计数边界，真实加载需 CS6 |
| 禁用/撤回 | 恢复本 owner 捕获的原缓存属性；不改他人属性 | Object mock 只验证普通对象流程，AVM1 引用别名仍须本机 |
| 暂停 | 不新增独立动画/相机时钟；原可见性/帧保持 | 真实 paused source-frame 与 WGC 对照待验 |
| 切图/退出/重入 | 只清理本 session，旧 token 不碰同路径新 clip | 需要真实 MovieClip 生命周期反例 |
| 捕获帧失配 | 旧层仍由同一 Flash 图像呈现，不以 native 缺帧为由隐藏 | 不需要伪造帧 ready；不代表已解决其他原生层失帧 |
| 画质与相机 | 原矩阵、原点、渐变、描边不改 | cache 重建/缩放画质/亚像素抖动必须做真实图像对照 |
| 性能 | 记录 Flash 源帧与 GPU 两个计量域 | 缓存属性 `true`、Present FPS 或 GPU 单层耗时不能代替 CPU 收益 |

如果四个固定沙袋或六个吊灯的缓存申请在源码上成立，但本机收益不足，也应保留候选关闭，不扩大准入集合凑迁移数。原层仍然存在，恢复无需重导出原稿或回写存档。

## 7. 本机复跑与失败收口

按 [测试选择矩阵](../agentsDoc/testing-guide.md) 和 [前景工具入口](../tools/map-foreground/README.md) 使用本轮隔离候选。全仓清点、候选配置和输出 hash 是机器事实入口；本文不维护另一份可变运行清单。

从仓库根目录重跑本轮清点和确定性比较：

```text
python tools/map-foreground/inventory/audit.py --root . --ref f636aa1d0af6e479d1ec9a8786e75f72ff9eb2e3 --out tmp/issue545-inventory/inventory.json --strict
python tools/map-foreground/inventory/audit.py --root . --ref f636aa1d0af6e479d1ec9a8786e75f72ff9eb2e3 --check tmp/issue545-inventory/inventory.json --strict
python -m unittest discover -s tools/map-foreground/inventory -p 'test_*.py'
node --test tools/map-foreground/test-retained-order.cjs
```

输出位于隔离证据目录，不覆盖 `data/environment/foreground` 的聚合派生物。缺失源、未知语义和未检查闭包必须留在报告中，不能只输出已知正例。

### 对照组

| 对照 | 做法 | 目的/限制 |
| --- | --- | --- |
| 原版 A | 原 SWF、原配置，候选关闭 | 真实基线；保留同一场景、镜头、战斗负载与采集方式 |
| 同层缓存 B | 仅给已核实对象请求缓存；父链/矩阵/深度不变 | 本轮首个可执行候选，记录申请与实际成本分别是什么 |
| 原生候选 C | 当前拒绝正式准入；只允许隔离顺序反例实验 | 必须先证明排序和失败交接，不能用 optional-decoration 成本顶替 |
| 无目标层 NONE | 隔离夹具仅排除实际 art 的绘制，保留机关/计数/身份 | 测量理论收益上限；不能成为生产配置或隐藏整个父容器 |

每组记录 source identity、实际入口、硬件、分辨率、画质、相机轨迹、是否录屏，使用同场景重复样本。
统计 Flash CPU/源帧耗时分位数、长帧、WGC 缺帧连续长度、GPU 合成成本、显存峰值、加载耗时和缓存切换事件；缺测不能记为零。
当 NONE 与 A 的差异没有超过重复噪声时，停止该组优化投资；B 已满足预算时，停止扩展原生层协议。

### 场景矩阵

- A03 historical/type61：首帧未就绪、资源失败、全镜头范围、暂停恢复、开波前/战斗/通关、退出与重入；对照线宽、渐变、吊点和其他 Flash 效果叠盖。
- A04/A05 两路线：只改资源/配置复用同机制，验证不同入场和离场轨迹；不得新增按 mapId 的运行时代码分支。
- 军阀：四固定堆缓存与两 WorldY 堆拒绝同时验证；回归门、NPC/车辆交互和地图往返。Source content 相同不改变负例归属。
- A10/A13 两路线：保持原层；核对 37 个滚动位置、`36→0` 接缝、窗口四边、上/下站、角色浮空、暂停/恢复、失败撤退、重入。需要后续候选时先过这一矩阵。
- 灯具：核对当前 anchor token、错误/迟到 token、父级 hidden/alpha、恢复、90 帧曲线与关卡拆除；不让可选原生装饰遮蔽真实灯光回归。
- 现有四处可选装饰、原始 92 式关卡、无前景地图：新候选不得误选，关卡/房间/完整背景身份继续 exact 匹配。

首个出现画面、排序、计数、交互、身份或恢复差异的样本即停止该批候选。撤回候选开关，重新入场验证原层恢复；不删除原稿、不手改 SWF、不升级为正式发布、不关闭 #470。

## 8. 本文证据范围

本轮已独立读取固定 SHA 的两条 CF6 runtime 配置、Cf6MapMechanism 生产文件并核对模板漂移、SceneManager/WorldDepthSpace/SceneLightBridge、军阀地图与沙袋 XML、两个电梯前框 XFL 根文档，以及七份外部挂件 FLA 的可达源闭包。FLA 的 local header 展开尺寸和 CRC 校验通过，未修改任何二进制。

未执行 Windows、真实 Flash CS6 编译、WGC、GPU 计时、游戏入场或人类画面验收。没有从静态证据推出性能百分比，也没有把准备件、默认关闭候选或理论反例记为已接管。全仓未知和缺失部分以机器清点输出为准。
