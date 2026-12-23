# #541 渲染、尾迹与空间裁决

## 结论与边界

采用 **正式生产链 + 局部有界表现组件**。保留恢复版可辨识的烟焰、静态耀斑、作者枪口动画、电弧、死亡激光、SBC 动态火衣/火星和体型投影；取消恢复版截断正式 renderer、捕获全局 factory、临时更换 `gameworld.子弹区域`、每特效 watchdog 和按墙钟重绘的执行权。此处只报告渲染专项，不替代主报告的数值/资源/发布裁决。

当前是生产候选，**不是原生音画签收**。任意仿射逻辑弹体迁移、全局前景/Host wire 改造为本单 NO-GO。三个已明确弹型的 identity-plane 兼容挂载可施工，并有条件保真及显式回退。SBC 三种静态噪声轮廓替代恢复版连续重绘，是有界表现近似；不得写成像素或运动纹理完全等价。

冻结：`18750bf6eb399d6aa5d4b982e82d984c2e31c8ec`。比较锚点：#462 正式合入 `93a94c570c62e90c83c56c76a77727ea154ef7c7`、恢复提交 `91138f409eb14ba09890f13b76e4c67297dc4345` / 首帧恢复 `97abd7f3f5e96d49eb0485c3469dc61ae9096ddb`、冻结 HEAD、当前候选。R0 隔离记录由主报告引用，本文件不自称在先验展开前完成。

## 路线及反例

| 路线 | 行为和工程代价 | 裁决 |
|---|---|---|
| A：仅删除恢复补丁，保留 #462 不变 | 单轨，但 #462 的 Ground 死光可被前景盖住，只有静态枪口耀斑；SBC 动态火衣、火星、体型投影被裁剪；忽略冻结 SWF 与 XFL 实质差异 | 否决，删除量不等于保真 |
| B：正式链复用几何/池/生命周期，局部恢复被裁剪表现 | 单一 `RayVfxManager`、唯一 factory bind；特殊弹显示挂载只在可证同平面条件下选择；静态形状缓存 + 有效帧 transform；局部预算与计数可审计 | 本候选 |
| C：整搬 Cfx 或全面迁移空间/Host | 前者恢复全局执行权、重复尾迹、颜色冒认、墙钟更新；后者跨入地图前景、碰撞空间与宿主协议，原生证据不足且代价远超本单 | 两者均否决；不借本单改 Host wire |

### 已执行的最小反例

1. 历史源体执行了真实 `CfxBeamLightningPatch.tryInstall` 和它安装的 wrapper，只把最后画图边界换成计数端口。恢复版及冻结版均捕获一个非目标绿色 prism 和一个已关闭 projection 的 XL2 请求：**捕获 2 次，正式 spawn 0 次**。不是根据 wrapper 字样推定有问题。
2. 冻结版真实 factory wrapper 与当前正式 factory 组合执行；同一真实生产 factory 创建的 XPML 弹体同时得到 `__sam4TrailOwner` 和 `__cfxRkArmed` 两套 owner，两个不同火焰 MC，**合计 10 层火焰**。各自幂等都不能抵消另一 owner。
3. 六种不满足 identity-plane 的条件（X/Y 位移、旋转、镜像、缩放、非直接世界父级）全部回到原区域，不分配新层。取消变换门的变异会被独立父链断言杀死。
4. 实际 `EffectSystem` 分配/回收方法体确认枪口 linkage 每次精确射击只提交一次；穿刺端点延长不会再次播放。取消 shot 幂等的变异被杀死。
5. 恢复版 `CfxSbcPatch.fire` 在平填充回退路径 **100 帧执行 96,900 次向量绘制调用**；候选已暖机的对应 100 帧执行 **0 次向量绘制调用**。此为源码方法体调用计数，不是 Flash 帧时或 GPU 成本。

## 生产落点

### 死亡激光：正式可达路径和局部表现

`RayVfxManager` 保持唯一入口。`WorkerProjectionPolicy.isNone` 仍先行裁决；其他武器的 prism 不会因绿色或 style 被认作 XL2；`Sam4DeathRayVisual.trySpawn` 必须验证弹种、来源 binding、世界、epoch 和精确 shot。预算、空间或身份不满足时返回现役 `RayVisualBridge`/fallback，不静默丢射线，也不在同一发途中从 native 切回局部。

现有 `Sam4DeathRayVisual` 已有十条 record 上限、每有效帧最多两次冷构建、静态电弧/宽光晕/核心/耀斑、跨穿刺端点合束、精确 shot 与 visual generation 分离。本单保留这些设计。改变仅为：

- 预约层由 `Ground` 改为正式 `Overlay`，恢复相对于世界前景的可读性，不写硬编码游离深度。
- 在成功局部表现的精确 `sam4RayShot` 上标记一次枪口交易，调用标准 `EffectSystem.Effect("铁枪能量弹枪火", …)`；该系统负责作者 timeline、正常池回收和效果计数。调用前已发布完整本地record/shot，调用最后置于局部异常边界；枪口失败只增加muzzleFallbacks，静态耀斑保留。同步退役或继任renderer出现后，旧栈不再写rec/新效果rotation。无 effect pool 的隔离夹具仍有静态耀斑，不能凭夹具宣称作者 linkage 已执行。
- 亮度恢复 86%–100% 范围的视觉 RNG 采样；在每两帧变体切换或尾部渐隐时更新，不因同帧每个命中端点重复抖动。暂停保留已采样 alpha。
- 无新增全局 effect wrapper，不改 `RayVisualBridge` wire，不拦截 `WorkerProjectionPolicy`，不根据颜色判断身份。

工具运行真实 BQP/伤害结算：三个目标各结算一次 400，三者 HP 从 100000 变为 99600；耗弹为一次成功提交的两发。驻留束预热后 1000 有效帧的新增 MC / 向量绘制 / native ray submission 均为 0。真实作者枪口播放时长、声画同步及 `EffectSystem` 原有共享池容量行为仍须原生观察；本单没有把它包装成一套新池。

### 火箭尾迹：唯一绑定、正确方向和退役

`Sam4ProjectileTrail.bind` 仍由标准 factory 唯一调用，覆盖 `萨姆地狱火箭弹`、`萨姆制导火箭弹`、`毁灭者穿刺榴弹`。前两者是可拦截单位弹，保留 WorldY 父链和相应生命周期；不可误塞进普通子弹 Overlay。三种尾迹的配置、五层火焰、最多 32 个火箭 record、最多 96 个烟团、每帧最多四个烟团新建、现有 `ObjectPool` 和 idle unsubscribe 均保留。

烟团方向改为投影真实尾喷点及该点旁的局部 X 轴单位点，两个复用 point 经 `localToGlobal → smoke.globalToLocal` 得到归一化喷射轴。此前只用弹体 `_rotation` 算三角函数会漏掉旋转/镜像父层。新增每个已准入 record 一个小点对象；每个特殊弹有效帧做两点投影，替代每个烟团重新计算原始角度。普通弹没有该分配。

销毁正式弹体立即 release，重复 release 幂等；烟团自然退尽后取消 frame subscription；SceneChanged 同步清空，不依赖下一帧 TTL。原生路径别名验证继续由 `Sam4ProjectileTrailTest` 承担。

### 三个顶层普通弹：条件兼容而非全局空间迁移

新增 `Sam4DisplayLayer` 仅由 factory 的普通 MC 分支在弹种精确为以下三者时调用：`XL2慢光脉冲弹`、`毁灭者穿刺榴弹`、`SBC穿刺铀制炮弹`。普通弹的额外成本是三个字符串比较；它们不进入 selector、不创建 owner、MC、计时器或订阅。真实生产 sender/factory 的 50 发普通弹负控已验证这些零计数。

准入前提为原 `子弹区域` 是当前世界直接子级，`x/y=0`、`xscale/yscale=100`、`rotation=0`，且当前 `WorldDepthSpace`、`DepthManager` 代际一致。只在该前提下，新父层与旧坐标平面完全一致；无需迁移 shootX/Y/Z、运动或碰撞器数值。由 `WorldDepthSpace.reserve/claim/owns` 取得世界直接子级的 `Overlay` 地址，缓存由世界持有，**类没有静态世界根，也没有监听器**。世界整体销毁递归收回该子层，无需一个已取消的帧回调补做清理。局部层被单独移除时，下一次acquire先以原space/owner/depth精确归还已空地址；尚被外来对象占用的地址不会释放。独立审阅曾复现100次局部重建耗尽该带，现120次移除/重建只占用1个地址、0次回退，累计admitted保持120；对应删除release的变异会被杀死。

`Overlay` 为 **1048200–1048299**：与普通子弹 4095、WorldY、Foreground 890000–899999、creation 900000–999999、效果 1048000、尸体戳 1048100 分离；深度最高值仍小于 AVM1 上限 1048575。该带只允许显式 owner 预约；`fixedBand` 不承认它，不能通过地图 `fixedDepth` 获得权限。它不改变 #470 的前景平面、静态缓存、遮挡 owner 或 Host projection 协议。

回退必须可见地报告：任何变换条件、空间关闭/代际不匹配、预约/claim 失败或同名外来容器，均保留原 `子弹区域`，`__sam4DisplayFallbacks` 增加。`getStats(world)` 返回 admitted/fallback 分母，无需常驻观察器。离线覆盖 **6/6 变换/父链回退**、**3/3 分配/同名失败回退**；真正玩法中是否进入该回退须实机记录。回退会丧失相对前景的顶层可读性，这是明确的条件差异，不能隐藏为“完全保真”。

### SBC 火衣：专用局部 renderer，借用弹体已有有效帧

`Sam4SbcFlameVisual.bind/update/dispose` 由 `Sam4SbcProjectile` 的初始化/运动后/显式 release 调用，`rememberBodyHeight` 由正式 SBC 控制器 tick 调用。没有新增 `onEnterFrame`、root clip、全局 live list 或 watcher。已有碰撞/伤害/声音/运动归各自正式模块负责。

- stage 1 保持无动态火；stage 2/3 显示九层温度轮廓、四条沿球轮廓的火衣、暖色 halo、十颗火星。继承恢复版三正弦边缘、尾部收尖、速度增益、左右滚行倾角 ±18°、中/高档 340/420px 尾长上限与火星相位。
- 连续重新生成顶点改为三个有限相位轮廓，首次只构建数字缓存。每个已准入弹体绘制一次三个变体，有效帧只做变体可见性、transform/alpha、火星移动。每帧没有新数组或点对象，没有 clear/path rebuild。去掉六条额外包裹小舌和每帧梯度重画，是明确的近似裁决；必须由原生视频确认仍能辨识有效火衣而非静态橙块。
- 世界局部 budget 最多 **8 个动态火衣，每有效帧 2 个冷构建**。准入失败保留当前 stage 的作者静态火层，按同一体型缩放/位置投影，记录 requests/fallback；不得隐形。测试持续请求 **8/10 准入、2/10 回退**，同帧冷突发 **2/3 准入、1/3 回退**。不把这些测试比例假装成玩家场景实际回退率。
- 动态组是原 `烈焰层` 的子级，原层停在其真实空白第一帧，继续处于作者球体之下；不创建兄弟尾带、不 swap 弹体深度，也不销毁作者 timeline。
- 球体的目标父平面高度按中立身体高度×1.4，夹在 74.5–305.45px。读取真实球体高度算局部比例，除以原弹根 scale，从而保留原 root 90%/100% 而不让外观缩小。暂停/瞄准抬枪时不会拿扩大后的枪械 bbox 覆盖中立身体缓存。
- `state.visualRadius` 是纯表现半径；只偏移球体与火衣使它们底缘贴住正式物理 ground row，滚动旋转按该半径显示。**弹根、area、物理 state.radius、弹道和碰撞权威不因外观改写**。90%/100%、0°/180°的四例底缘和根不变通过源方法体测试；非等比根与作者图像/碰撞包络差异保留原生门。
- 显式 dispose 同步归还预算/删动态子级/恢复作者子级原 transform和原stage。动态子级消失或token丢失而父作者层仍属本owner时，degrade同步释放active预算、记fallback/degraded、恢复stage2/3静态火衣并保持当前体型/贴地；不等待新的有效帧。球体被单独交给继任owner时，仅恢复仍归本owner的作者火层，不改继任球token/scale。普通对象 owner token 保护同路径重建的新球体、火层和新世界；不等待下一帧 watchdog。预算和 MC 都随世界/弹体父链持有，静态缓存只存有界数字。

## 真源与恢复产物的定点证据

静态输入为冻结的实际 `Antigravity专用素材.swf` 由 FFDec 导出的 CS6 XFL，以及仓库可编辑 XFL。原始对照见主流程的 `tmp/issue541-antigravity-wrapper-comparison.json`。FFDec 会拆 graphic、补默认 Matrix、展 tween 帧和量化 16.16 数；计数或文件 diff 本身不能证明玩家画面变化。

| 接口 | 定点事实 | 裁决 |
|---|---|---|
| XL2 两枪壳 | `枪口位置=(373.15,-57.5)` 一致；`动画` 平移 `(-80.1,-136.6)`、scale≈0.491333008 一致；首帧 stop 一致 | 保留正式源，不整体回搬 FFDec 文件；内层像素仍 native gate |
| XL2 慢光弹 | `area` 为 31×7.6、tx=1.5；binary d=7.5999908447 属定点量化；两帧 stop/remove 语义一致 | 保留正式源码/接口，不按格式差异修改碰撞 |
| A-24 枪壳 | binary枪口 `(233.3,-31)`、动画 `(-71,-99)`、scale≈0.328475952；formal源 `(350.95,-33)`、`(-105.45,-135)`、≈0.49272 | 同XPML以assembly.restoredPlacement定点回填，保留内层真源；握持/近距枪口原生签收NOT_RUN |
| SBC 枪壳 | binary枪口 `(201.75,-44.65)`、动画 `(-117.75,-126.75)`、scale≈0.346374512；formal源 `(302.65,-67)`、`(-176.65,-190.15)`、≈0.51957 | 同样施工正式assembly接口，避免本地renderer去覆盖美术根；背负、手持和蓄力枪口逐项native门 |
| A-24 榴弹 | `area` 为 32×9、tx=1；消失链普通爆炸、0.4 比例、Z=80 与恢复 binary 一致 | 保留正式消失源；斩杀数值由物品/标准链另证 |
| XPML 两枪壳 | binary 枪口 `(309.6,-53.85)`，formal 源 `(422.1,-72.25)`；binary 动画 `(-59.4,-112.2)`、scale≈0.4，formal `(-68,-149.8)`，普通0.4/制导0.531280518 | 实质坐标差异，不能归为 FFDec 格式；已裁决在assembly.json以restoredPlacement明示并由build.py定点生成两命名接口，保留SVG/正式帧脚本/图标。主流程负责P1源候选施工，原生枪口/手持/近距出弹视频签收仍 NOT_RUN |
| XPML 两火箭弹 | area=80×16、tx=1 一致；消失 label 第3帧一致；binary 分拆多个 graphic 对应正式总装，不能按实例数量定视觉差异 | 保留源组件关系和正式单位弹生命周期，内层动画/制导光/尾迹由原生逐帧对照 |
| 地狱火箭消失效果 | binary `击中地图效果=""`，正式源显式 `XPML21火箭爆炸`；普通爆炸、Z=150 与属性锁定链相同 | 保留显式爆炸效果，不为了匹配旧空值再次裁掉已保留表现；原生检验地图/目标命中是否出现重复爆炸，并由维护者签收 |
| SBC | binary 球体/火层 placement≈3.4，area=136；原可编辑源 placement=1、area=40；另有0.65/160与正式1.0/240的执行补丁对应关系 | 不能用旧注释149px推翻实际源。纯表现缩放已按实际球体尺寸补齐；碰撞/爆炸数值裁决归 SBC 专项，发布前必须和其最终资产合同共同验收 |

XPML内层动画进一步定点检查：formal两变体各12层，FFDec导出为251/254层；首两帧stop且无新增具名接口。展开后234/237个placement为identity，另10种矩阵属于局部primitive/graphic；尚无证据把这些局部矩阵认定为整枪额外统一放大。记录见evidence/xpml-inner-animation.json。没有从这些静态证据声称“所有美术源与 binary 已等价”。具名接口已找到可审核的具体差异，后续以正式源重编成套候选产物签收，不能把恢复的旧 SWF 混进新代码包当作关闭证据。

## 可复跑工具、负控与结果

```sh
node tools/issue541/test-rendering.cjs
# fetch-depth:2 的CI只跑当前候选，历史三组明确跳过
node tools/issue541/test-rendering.cjs --candidate-only
node tools/tests/issue462-xl2.cjs --candidate-only
node tools/tests/issue462-xpml-a24-trail.cjs --candidate-only
```

新工具执行生产 AS2 方法体，沿用已有源执行器和显示原语 port；历史版本由精确 Git ref 读取，记录 source SHA256。输出默认 `tmp/issue541-rendering/rendering-results.json`，可用 `CFN541_RENDER_OUTPUT` 定向。仓库归档为 `evidence/rendering.source.json` 和 `evidence/rendering.source.log`。

归档时完整历史+候选模式为 **18 组通过、501 个断言、7 个变异负控全部被杀死**；浅克隆CI的 `--candidate-only` 模式为 **15 组通过、490 个断言、3组明确SKIPPED_HISTORY、7个负控被杀死**。七个负控分别去掉：坐标平面准入门、精确shot枪口幂等、尾迹bind幂等、枪口异常隔离、失效Overlay预约退还、动态火衣丢失后的作者stage恢复，以及注入一个错误的SBC弹根缩放。每个都有外部可观测 parent/clip数量/root transform 不变量。生产方法体测试的端口只承担 display primitives/asset播放/Sound/原生宿主边界，没有用手写结果替换伤害、factory、所有权或交易代码。

既有 #462 XL2 与 XPML/A24 尾迹 suite 亦通过。旧 XL2 暂停断言曾把亮度硬编码为100，现捕获86–100范围内的已采样值，暂停须严格保持该值；这是新表现合同的断言更新，不是降低容差。既有 factory executor 显式加载新增类，因为它不自动解析 AS2 import。第一次夹具因枪口坐标处于视口外、暖机起点不同产生的失败未伪称生产缺陷；修正前日志保留在 tmp，最终门禁仅报告修正后执行。

## 原生验收矩阵：全部 NOT_RUN

| 门 | 现有交付/操作 | 尚不能由离线结果证明的内容 | 状态 |
|---|---|---|---|
| N-R1 编译 | 正式 CS6 compile plan；asLoader 三包及受影响 Antigravity/音频/物品源成套编译，0 errors/0 warnings、32K重试/产物hash回执 | AS2 编译器语义、linkage实例化与发布闭包 | NOT_RUN |
| N-R2 真实身份/父链 | 新 `Sam4DisplayLayerTest.runAllTests()`，现有 `Sam4ProjectileTrailTest`、`Sam4Xl2Test`；native同路径世界/层/弹体重建，旧回调/旧dispose/暂停销毁、同世界120次动态层回收 | AVM1路径引用重绑定、unload/GC顺序 | NOT_RUN |
| N-R3 三弹物理/可见性 | XL2慢光、A24、SBC分别测前景门/物件前后、地图碰撞、Z排除、相机/剔除、暂停中毁弹、场景更换；记录 admitted/fallback 分母 | 真实SWF attach父链、碰撞坐标、变换回退视觉降级 | NOT_RUN |
| N-R4 烟焰/死光 | 左右上中下、移动/站立、多个穿刺目标、多人并发；对照恢复包录像；真实作者枪口、静态耀斑、烟层遮挡、亮度与电弧 | 像素、动画时序、爆炸是否重复、主观可读性 | NOT_RUN |
| N-R5 SBC | 各stage、小/中/大体型、90%/100%根、左右滚行、地面/空中、预算突发/溢出；观察球/火衣贴地、旋转、火星、音画 | 有限变体近似是否可接受、作者碰撞包络、音频及尾部形态 | NOT_RUN |
| N-R6 #470/后继 | 原生前景与宿主投影两路；确认 World Foreground/StaticForegroundCache 遮挡和 wire policy 无回归 | 外部合成器无法仅靠 AVM1 sibling depth 推断相同层级 | NOT_RUN |
| N-R7 性能 | 同硬件/相同场景与配置、固定输入/种子、预热，ABBA顺序重复；记录P50/P95/P99/最差帧、MC/GC/任务/池/wire计数 | 真AVM1执行成本、GC暂停、像素混合负载、整场景帧时 | NOT_RUN |

`Sam4DisplayLayerTest` 使用真实 MovieClip 验证同名路径与 owner token、正式深度、变换回退、90%反向 root 的局部贴地和暂停显式清理。它自己使用隔离几何 MC，**不替代作者资产加载/真实地图/像素/声音测试**。失败时须保留具体 `[TEST_FAIL]` 输出；不能以 Node suite 绿色代签。

## 隔离、回退和后续删除条件

此候选没有再次接管 sender/factory 全局变量，公共热路仅有精确三弹匹配和已有 trail bind。回退必须按主报告整套源码、数据、真源、catalog/roots/exclude、三包及美术/音频产物进行，禁止混装旧 SWF。若原生证据否定 Overlay 路线，回退本单的 selector调用/新类、死光带选择及对应地址合同为一组；identity fallback仅是运行时保守退路，不能用来隐瞒失败的候选签收。

将来正式 renderer/前景 Host 已提供具名 presentation plane、明确空间投影及经原生证明的生命周期时，可替换/删除 `Sam4DisplayLayer` 的本地兼容租约；新的接缝必须继续保留三种弹型精确身份、默认普通路径零分配、可见回退分母和同名世界反例。FlashPlayer 退役前，保留 `WorkerProjectionPolicy` 与标准 native/fallback 可达性，不把 AVM1 局部几何当未来宿主的唯一实现。
