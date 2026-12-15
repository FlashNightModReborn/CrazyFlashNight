# 子弹原生表现目录

`build.py` 从原版子弹与雾人整合特效两套已发布的 SWF 生成原生白名单，XFL 是两套库的编辑源。
普通、加强普通保留三角样式。穿刺、次级穿刺、无壳穿刺、精制普通、普通无壳的直射与联弹单元各用自己的样式。
冰冷、烈焰和能量普通弹的直射与单元只在裁切 RGBA、尺寸与偏移全部相等时共享样式。
用仓库的 CS6 入口发布任一库时，会同时检查子弹和战斗特效的派生目录。替换成品 SWF 时，用
`python tools/combat-fx-assets/after_publish.py --swf <实际 SWF 路径>` 刷新对应消费者。

```powershell
python -B -X utf8 tools/combat-bullet-visuals/build.py
python -B -X utf8 tools/combat-bullet-visuals/build.py --check
```

完整生成复用战斗特效工具的导出 ID/JDK 定位，使用本目录的 `BulletSpriteExporter.java`、
已安装的 Java/FFDec 和 Python/Pillow；不执行帧脚本，不修改 SWF，不安装工具。只读取零基第 0 帧，保留原来的
渐变、注册点与透明度。原版库的 Symbol 13 → Symbol 12 和雾人库已审阅的 `area` 符号均须全透明。
联弹内嵌的次级穿刺不会收到组命中回调，单弹爆炸阶段仍归直接弹。

细长联弹单元没有碰撞 area 撑开外框，直接使用 FFDec `FrameExporter` 的几何边界会裁掉
原有 GlowFilter。专用导出器以明确的外扩画布调用同一 FFDec 渲染器，任何非透明像素触达
画布边缘即拒绝生成；外扩仅改变光栅视口，不修改源符号。生成后再按实际 alpha 裁切并保留偏移。

`bullet_styles.v2.json` 保留前八个索引。前两个是普通与加强普通，2–4 是三种穿刺单弹，5–7 是对应联弹单元。
新增样式按配方末尾追加。每个目录最多 256 个样式、1024 条来源记录。JSON 上限 2 MiB，
PNG 上限 17 MiB，图集每边不超过 2048 像素。生成器试排 512、1024、2048 三种图集宽度，
选用最小面积，同面积时取较窄的图集。图集位置变化时，样式索引、裁切像素与注册偏移仍可分别核对。
无对应消费方的 `ordinaryLinkage` / `gunChainUnitLinkage` 为 `null`。
三角样式使用 `kind: triangle` 和原顶点；精细外观使用 `kind: sprite`、图集矩形、
裁切偏移和源单位尺寸。`bullets-atlas.v2.png` 每两个像素对应一个 Flash 单位，带双线性采样隔离边。
构建端核对 XFL、源 SWF、生成器、FFDec 与导出器的摘要。运行时核对来源与链接绑定、实际 PNG 摘要、
图片尺寸、矩形、比例和映射唯一性，再启用原生子弹外观。已部署的旧 Host 读取原 v1 目录和图集，新 Host 使用 v2 配对资源。

`--check` 检查配方、闭包、PNG 头与体积、派生元数据、容量常量和确定性排版夹具。
重绘使用同一套 JDK 内的 `javac` 和 `java`。校验原有 15 个样式时，使用已验证的
Adobe Animate 附带 Java 17.0.10。不同 Java 运行时可能在滤镜边缘产生像素差异。
实际尺寸与体积读取本轮输出，不复制成长期性能结论。GPU 只接管表现，AS2 的碰撞、预算、
命中和生命周期不由图集或视觉单元数量决定。

### 穿刺皮肤与动态弹体

进阶数据可用 `pierceVisual` 指向普通单弹目录中的外观链接。四款墨冰、狱火仍继承原 `bullet`。
`ShootInitCore.projectWeaponTraits` 随枪槽同步外观。只有实际 `子弹种类` 为「穿刺子弹」时，
`BulletVisualProbe` 才在当次协商表中重查样式索引。缺失外观或配件改弹仍按最终弹种显示。
不把特效库的穿刺元件作为逻辑弹体挂载，它的碰撞帧和注册点不同于原弹。

追加同类外观时保留既有索引，在 `SPRITES` 末尾登记来源，运行上面的构建和检查。
`BulletFlightProfile.Resolve` 将样式 ID 绑定到外观预设。预设指定定位用的单弹、形状、两种颜色、
周期（游戏帧）、尾迹长度与半高。以定位弹的矩形确定前端和中轴，使用外观自己的图集采样。
普通样式保留原路径。动态样式在单个四边形内绘制，复用样式槽 24–27 和当前快照的源帧号，
暂停不走墙钟。碎晶、火星只在弹体附近变化，销毁后不留独立实例。修改原生预设或着色器需成套发布。

`scripts/run-pierce-bullet-tests.ps1 -OwnedReadOnlyHost` 读取实际装备与子弹图集目录，记录三帧
`PierceFlight`。行依次为 88 式、M14、SVD、SSG 04，列为原版、墨冰、狱火、黑爪。
将 `CF7_TEST_PIERCE_TRACE` 指向本轮完整行为日志、`CF7_TEST_PIERCE_ROOT` 指向对应资源根、
`CF7_TEST_SHARED_WORLD_CANDIDATE` 指向已验候选根，使用 Launcher 测试入口过滤
`PierceFlights_ReplayPublishedWeaponsFromFlashThroughNativeDraw`。可指定
`CF7_TEST_PROJECTILE_GALLERY_EVIDENCE` 为输出 JSON 路径，同目录会保存 GPU 读回帧。

### 穿刺逻辑核对

穿刺默认命中/地图行为由 `PierceBulletLifecycle` 和 `PierceBulletProfile` 统一。
本阶段保留真实 MovieClip 的 `area`、标签和 Flash 帧时钟：次级首次真实命中后的间歇碰撞，
以及真穿刺消失阶段的碰撞窗口仍由原时间轴提供。预算加载、结算段数累计和严格超预算删除
保留现有实现。本阶段不宣称完成穿刺 MC 去除。

定向验证用 `scripts/run-half-pierce-tests.ps1` 检查普通弹续穿、实际联弹导出与属性派生。
`scripts/run-pierce-bullet-tests.ps1` 使用真实发布素材的旧/新路径并排对照帧号、碰撞区域、回调状态和销毁时点。
`BulletVisualCatalogTests` 验证纹理、映射与畸形输入拒绝。
CS6 编译与实际 GPU 运行由主控排队，不并行争用同机测试资源。

## 穿刺等价适配核对（2026-09-28）

核对基线为 `28bfcd3f83` 加本轮穿刺适配工作区。真实 CS6 `TestLoader` 已完成本轮
341 项断言，Compiler Errors 为 `0 个错误, 0 个警告`，本轮 suite 为零失败。
其中三种穿刺各经真实 `BulletFactory.createBulletInstance` 创建；十五组原始 SWF 帧脚本与
新 profile 实例并排推进二十帧，比较帧号、`area` 实际矩形、命中钩子状态、预算累计和销毁时点。
此计数是本轮结果，不是未来修改可沿用的固定通过数。

关键轨迹：次级实际命中进入 Flash 第 2 帧，该帧无 `area`；第 3/6/9 帧恢复 `area`，
第 10 帧脚本移除。真穿刺在未触发消失前始终停在第 1 帧；消失序列保留第 3/5/11/15 帧的
不同碰撞矩形，第 17 帧移除。移除发生在连续两次 `onEnterFrame` 采样之间，因此本轮保留
Flash 帧时钟，不在子弹 `onEnterFrame` 内增加一个可能提前销毁已入队实例的计数器。
次级不存在的“消失”标签保持空转，没有顺手修正为新终止规则。

源码与实际轨迹交叉核对如下：

| 边界 | 处理与证据 |
|---|---|
| 默认 hook 是否被 XFL 覆盖 | Factory 在 `attachMovie` 的初始化对象中提供默认函数；原 XFL 第 1 帧仅在相应字段为假值时安装旧函数，因此保留新的函数。原 `已爆炸=false` 与 `stop()` 仍照常执行 |
| 自定义回调 | `prepareInit` 复制已有函数引用，不包裹、不提前调用，不回写发射模板。实际 custom-hit/custom-map 场景各只增加一次原计数，未额外触发爆炸或地图删除 |
| 次级联弹单元 | Factory 只为直接单弹选用 profile；联弹仍走组生命周期，单元挂载路径没有调用本适配器，也没有新增从组向内嵌单弹派发命中的通道。实际单元外层没有单发命中 hook |
| 穿刺预算 | `BulletInitializer` 与 `BulletQueueProcessor` 未改。次级 3、横向模板覆盖 2 仍乘原霰弹值；结算继续累计 `actualScatterUsed`，结算后严格超预算才删除，不新增同目标去重 |
| 图片注册点 | 从实际 SWF 矩阵导出，偏移为“外扩视口最小坐标 / 20 + alpha 裁切像素 / 2”。次级单元相对单弹仍保留 `(+6.75,+0.95)`；其他穿刺也保留各自原注册点 |
| alpha / tint / glow | 原 SWF 的色彩变换和滤镜由 FFDec 应用一次；RGBA 图集不叠加第二份 tint/glow。Host 解码为 BGRA 预乘 alpha，native 采样解回直通颜色后调色并保留图集 alpha 与实例 alpha 的乘积。专用外扩视口消除了细长单元 glow 被几何边界裁切的问题 |

完整光栅化连续两次得到相同目录与 PNG 字节，派生 `--check` 通过。SWE-2 Max 使用冻结的
只读源码包完成独立审计；其建议向联弹单元追加命中派发会改变既有行为，未采用。

`settleHit` 相关用例采用确定性 DamageResult 边界夹具，用来核对 actual-only hook 与记账顺序，
不覆盖完整伤害公式、游戏内敌群或玩家感官验收。真实 GPU、候选执行和标准入口验证由各自证据确认；
本轮穿刺逻辑没有移除 MovieClip/area 壳，也没有把 native 绘制或这些断言升级为完整实战验收。
