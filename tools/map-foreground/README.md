# 地图原生前景

普通地图由美术资源、声明式 `source.json` 和关卡的 `<Foreground>profile-id</Foreground>` 接入。地图身份与演出模板分离：同一背景可在不同关卡／子关选不同演出，多个房间可复用同一 profile 和素材。新增使用现有 `static`、`concert`、`riot` 或 `overpass` 模板的地图，无需修改 AS2、C#、C++、着色器、生成器或逐图白名单。

原生层当前只准入**可选装饰**。固定遮挡、WorldY 交错、交互和遮罩依赖仍由 Flash 保持原显示关系。WGC 已将原画面拍平，后叠纹理不能证明与保留的 Flash 像素顺序等价。精确帧身份、资源或配置失败时停用可选装饰；本工具不隐藏、卸载或跳过任何旧 Flash 层。

## 存量清点与同层缓存候选（#545）

存量固定遮挡另走默认关闭的 `StaticForegroundCache` 候选：只请求原实例的 `cacheAsBitmap`，保持父链、深度和唯一绘制实例。它不进入原生可选图集，也不代表已经通过 Windows／WGC 画质或性能验收。

- [全仓清点](../../docs/issue-545-inventory.md)：`inventory/audit.py` 从指定完整 Git 提交读取真实消费者、XFL／FLA／SWF 和脚本；输出机器清单及不可读、未知项，准备件和候选不计接管。
- [缓存配置与验证](cache/README.md)：`data/environment/foreground/retained-cache.json` 独立登记资源闭包和精确消费者；CF6 A03／A04／A05 与军阀固定沙袋共用运行时，WorldY 同图负例拒绝。
- [复杂层裁决](../../docs/issue-545-complex-layer-decision.md)：保留 A10／A13 电梯、混合稿、遮罩与交错物件；记录全局后叠改变像素顺序的可复现反例和本机验收矩阵。

```text
node tools/map-foreground/cache/check.cjs --check
node --test tools/map-foreground/cache/test.cjs tools/map-foreground/test-retained-order.cjs
python3 -B -m unittest discover -s tools/map-foreground/inventory -p 'test_*.py' -v
python3 tools/map-foreground/inventory/audit.py --root . --ref <完整提交SHA> --out tmp/issue545-inventory/inventory.json --strict
python3 tools/map-foreground/inventory/audit.py --root . --ref <同一完整提交SHA> --check tmp/issue545-inventory/inventory.json --strict
```

缓存开关仅对 `cf7_agent_` 隔离存档前缀生效；具体开启、恢复和原生 focused runner 见缓存 README。默认关闭无配置加载、全场扫描或新计时器。首次安装须按合并后的 AS2 源重编三包；上述 Node／Python 通过不能替代 CS6、AVM1 和实机画面签收。

#545 与 P0 并行时仅运行既有派生物的 `--check`，不执行本页面向完整美术批次的共享 `--write`，不覆盖 `atlas`、`catalog`、`migration` 或 `prepared`。

## 文件职责

| 文件 | 所有者与用途 |
| --- | --- |
| `data/environment/foreground/source.json` | 手写素材、模板实例、保留项和旧层的消费者源 |
| `data/environment/foreground/sources/legacy-atlas.svg` | 三个已有演出的可编辑矢量母版；由旧生成器机械迁出，原图像字节保持一致 |
| `data/environment/foreground/sources/legacy-layout.json` | 母版中的 sprite 矩形和切片列数；不存派生 alpha 裁切结果 |
| `atlas.png`、`atlas.json` | 派生运行图集与透明区切片，旧版 2048×1024 区域保留在左上角 |
| `catalog.json` | 自动派生 Host 接入目录，绑定图集 SHA；只含模板与 resolved 世界坐标，不含美术编辑逻辑 |
| `prepared/*.png` | 保留 Flash 的存量资产离线准备件；不进入运行图集，不增加 GPU 常驻显存，不表示已经迁移 |
| `migration.json` | 自动派生输入／生成器／输出 hash、真实消费者、去重组、允许与排除项、未验证项 |

`build.cjs` 是 CLI，`pipeline.cjs` 是有界校验和派生实现。SVG 图元已从生成器源码移出。新前景只接收可编辑的纯矢量 SVG。栅格化仅用于自动派生的图集和离线对照，不得使用位图母版、截图描图或外链纹理。A03 和 A10 沿现役 CF6 SVG 真源，不从 SWF 重新描摹或另造一份编辑源。

## 重建、预览与批次

使用项目固定的 Node 环境与 **sharp 0.35.6**。工具拒绝不同 sharp 版本；迁移清单还记录 libvips／librsvg 版本。仓库根目录执行：

```text
node tools/map-foreground/build.cjs --plan
node tools/map-foreground/build.cjs --write
node tools/map-foreground/build.cjs --check
node --test tools/map-foreground/test.cjs
```

默认模式也是 `--check`。`--plan` 完整派生到内存，输出机器可读 create／update／delete 清单，不写文件。`--check` 比较全部输出，缺文件或内容过期时返回非零。XML、SVG、JSON 和生成器脚本的 CRLF 统一按 LF 计算，二进制 PNG 和 SWF 逐字节读取。`--write` 只更新派生物。删除旧 `prepared/*.png` 前须核对旧清单和哈希，未知或被修改的待删除文件会保留并报错。

单独准备一批保留项：

```text
node tools/map-foreground/build.cjs --plan --batch cf6-chandelier,cf6-elevator-front
node tools/map-foreground/build.cjs --write --batch cf6-chandelier
```

`--batch` 仅选择列出的 retained asset PNG，不写共享 `atlas`、`catalog` 或 `migration`。所有配置与消费者仍先完整验证。批次准备后、交付前必须运行不带 `--batch` 的 `--write` 和 `--check`，从全量真源收口。不能把一次局部准备称为完整交付。

隔离预览或复跑可用 `--root <项目路径> --manifest <项目内相对JSON路径> --out <输出目录>`。工具不会运行 AS2、发布 SWF、启动游戏、访问存档或调用网络。

## 下一张普通地图需要改什么

已有演出可以直接复用。只在关卡 XML 的目标子关中写一个 `Foreground` 标签即可。需要新的位置、素材或视差时，再向 `source.json` 增加 profile。以下示例复用现有 `lamp` 图元。

在 `profiles` 中加入：

```json
{
  "id": "factory-top-lamps",
  "template": "static",
  "items": [
    {"asset":"lamp","x":120,"y":12,"scale":1,"parallaxX":1,"parallaxY":1,"layer":0},
    {"asset":"lamp","x":640,"y":12,"scale":1,"parallaxX":1.2,"parallaxY":1,"layer":1}
  ]
}
```

在原关卡 XML 的目标 `SubStage` 里添加一行。保留原有的 `Background` 与其他字段。

```xml
<BasicInformation>
    <!-- 原有其他字段保持 -->
    <Foreground>factory-top-lamps</Foreground>
</BasicInformation>
```

生成器读取 `data/stages/list.xml` 和各目录的 `__list__.xml`，扫描 `data/stages` 下的 XML。关卡名取注册表 `Name`，房间号按 `SubStage` 在文档中的顺序从零计数，背景取该房间的完整路径。`rooms` 和 `stageSources` 不再允许手填。未注册的有效绑定、错位或重复的标签、未定义的 profile 都会使生成失败。注释不会启用前景。同一关可在不同房间独立添加配置。

书中历险等生成式关卡应改其输入真源并执行既有生成器。新增运行时生成式房间须先对接真实身份来源，不手改 `*.runtime.json`，也不伪造 XML。普通关卡编辑后运行以下命令，一起提交手写资源、配置及自动输出。首次安装本轮通用 AS2 和 Host 能力需构建，后续普通地图数据接入无需重编 SWF 或修改运行时代码。

```text
node tools/map-foreground/build.cjs --write
python tools/derive-stage-select-intel.py
node tools/map-foreground/build.cjs --check
python tools/derive-stage-select-intel.py --check
```

若使用新 SVG，另在 `assets` 中登记 `{id, source, pixelsPerUnit, semantics:"optional-decoration"}`，并将 static item 的 `asset` 指向它。普通装饰 SVG 放在 `data/environment/foreground/sources/`，`source` 填仓库相对路径。该目录和关卡 XML 已纳入 CI，无需逐图改工作流。图集按稳定 ID 顺序装配，完全相同的 RGBA 像素和尺寸共享一个矩形；语义不同的输入不互相升级所有权。旧 sheet 位于左上角，新增可选素材只能排在其后；需要时把 `atlas.height` 增到不超过 2048，超出预算明确失败。宽高最大 2048，不修改 GPU ABI 或默认扩大纹理上限。

## 画面和悬挂件验收

- 沿用原图的线宽、明度、色板和材质简化程度。保留视差和演出信号，减少非必要的强光、颗粒和覆盖面积。开关对照时需能看清人物、头顶信息、危险提示和原灯位。
- 新素材拒绝内嵌 PNG、JPEG、SVG 的 `image` / `feImage` 元素、外链和活动内容。旧 A10/A13 混合稿只凭既有规范化内容摘要用于 `retained-flash` 离线核对。内容改变、借用相同字节作为装饰或往母版里加位图都会被拒绝。图集 PNG 只从矢量稿派生。
- 从图外垂下的装饰，在 `assets` 对应项声明 `topAnchors`。数组每项为一条吊索距 SVG viewBox 左边界的源单位数。举例，大学城路牌两条吊带为 `[38,180]`。要同时延伸矢量路径、调整 viewBox 和放置坐标，不能只扩大透明边。可用 `columns`（1 到 32）切掉大块透明区域，切片数计入每套 512 个矩形的预算。
- 对有声明的素材，生成器核对各吊点从首行开始的连续像素。取普通相机上界 `cameraY=0`，按 Host 的缩放上下限 0.2 和 5 计算顶边最大值，留出 `data/combat_visuals/screen_shake.v1.json` 的震屏幅度和 2 个舞台单位的滤波余量。报告保存在 `migration.json` 的 `mounts`。有自定义镜头偏移的房间要另验实际边界。
- 新样板验收应包含四角、八向移动、最远和最近镜头、急停反向、暂停恢复及切图。记录实机原生画面，核对连续线缆的接头、吊点、屏幕边缘、视差和前后关系。几何检查不能替代实机遮挡检查。性能对照先固定相同 Flash 源分辨率，再独立测自动画质。不要把录屏轮计入开关性能差值。

## 坐标与语义合同

- 源 item 的 `x/y` 表示 **SVG viewBox 裁切后的左上角世界坐标**，`scale` 是每个源单位对应的世界单位。工具解析 viewBox 宽高，再生成中心坐标与尺寸。viewBox 的原点留在迁移清单中，不能再从已适配的 holder 坐标减一次。
- `pixelsPerUnit` 只决定派生图像密度，不参与世界放置倍率。A03 的 `[111,0.55,1211.95,178.75]` 与 A10 的 `[-240,-194,480,388]` 均被原样记录；现役 CF6 的 `128/75` 在消费者中单独校验。
- `parallaxX/Y` 范围 0–2，1 为通常世界跟随。Host 使用现有相机与 1024×576 逻辑舞台，按中心映射 `512+(worldX*zoom+cameraX-512)*parallaxX`，Y 使用 288。它不创建第二相机或新窗口。
- `layer` 是一个 profile 内的前后顺序，必须为 0–511 严格升序整数；它不是 Flash 世界绝对深度，也不能模拟 WorldY 交错。
- 每个 static item 的 resolved 宽高为 0.001–1600 世界单位；切片总数不超过 512。所有参数必须有限，未知字段、模板和语义拒绝，不静默忽略。输出同时遵守现役 Host 的 PNG 4 MiB、atlas JSON 128 KiB、catalog JSON 1 MiB 字节上限。
- 房间的 `Background` 必须是完整 `flashswf/backgrounds/...swf` 路径。关卡、从零开始的子关编号、完整路径和 profile 都 exact 匹配；相同背景名不自动开启演出。

`static` 不依赖实际开波，可在已有可信帧身份的无弹／开波前场景工作。`concert`、`riot`、`overpass` 保留专用演出行为，仍要求真实波次。模板的必需 sprite 闭包在构建与 Host 端校验。配置只观察战斗，不参与角色、碰撞、刷怪、灯位判定或结算。

## 已有样板与存量批次

| 实际关卡 | 子关 | profile | 完整背景相对路径 |
| --- | ---: | --- | --- |
| 大学城周边 | 0 | campus-checkpoint（static） | `flashswf/backgrounds/gk12_1_BG.swf` |
| 摇滚公园 | 4 | concert | `flashswf/backgrounds/gk15_5_BG.swf` |
| 堕落城的骚动 | 0 | riot | `flashswf/backgrounds/gk15_5_BG.swf` |
| 深入禁区 | 3 | overpass | `flashswf/backgrounds/deep-zone/gk24_dz_4_BG.swf` |

公园与委托是同图异演出证据，目录化后仍独立匹配。三个原有模板的图集 SHA-256 为 `19f61cc62aec7395021f3e3c0973b946c8e93f21f15d4801d718f07616d94467`，迁出的 SVG 重新渲染仍为原 311,261 字节 PNG。

CF6 两条实际 `routeId`（`historical`、`type61`）有 10 个前景消费者、5 份 SWF。工具读两份现役 runtime JSON，对 consumerSources 内全部 `role=foreground` 条目要求与声明集合完全一致，逐项比对 route／map／url／x／y／scale／宽高；缺少消费者、非有限宽高、未支持的 sortY／visualScale／矩阵等覆盖均拒绝；每个保留资产通过 `contentSha256` 锁定去掉顶层 Metadata 后的 SWF 内容。任一引用偏离即中止，须核对新母版或拆组。当前的两组是 A03/A04/A05 与 A10/A13。A03 母版派生一份 3636×537 吊灯 PNG，复用到六条迁移准备记录；A10 母版派生一份 1440×1164 前框 PNG，对应四条记录。A10 含已有内嵌纹理，不宣称为全矢量。

这两组均标为 `retain-flash`。现役加载计数、parent、排序、遮罩、滚动、光源锚点和原 SWF 都未更改；prepared PNG 未进入运行图集，也没有创建原生房间绑定。A04/A05 的新增手写差异只有消费者配置，构建工具没有逐图分支。Node 夹具覆盖跨房间复用和同图异 profile。可移植 Host 检查还会逐个读取真实目录中的静态房间，将首个图元对准镜头，验证开波前能产生有效矩形。

## CS6 与本机验证入口

本轮输入是现有可编辑 SVG，全部必要栅格派生可在云端执行。直接给工具 XFL／FLA／SWF 会返回 `LOCAL_EXPORT_REQUIRED`，不会擅自扁平化、反编译替换母版或静默丢弃脚本语义。继续编辑原生工程时，使用既有 [CF6 原生矢量装配](../cf6-map-runtime/native-vector/README.md) 和真实 CS6 发布流程；例如 A03 的明确目标：

```powershell
scripts/compile_test.ps1 -Target 'flashswf/backgrounds/cf6/CF6_A03_foreground/CF6_A03_foreground.xfl' -PublishOnly -VerifySwf 'flashswf/backgrounds/cf6/CF6_A03_foreground.swf'
```

该命令只发布 SWF，**不是 XFL／FLA→SVG 导出器**。本轮没有实现未被样本使用的通用原生源导出，未来这类源型接入仍需本机导出及来源回执适配。必须遵守全局编译锁、scratch 恢复和新鲜 Compiler 0/0；上例是本机对照发布入口，云端未执行。不改 `.as` 或 XFL 的资源／配置样例不需要额外编译旧 SWF。原生源码安装与全部 asLoader 发布沿 [测试指南](../../agentsDoc/testing-guide.md) 和 `scripts/publish-asloader-modules.ps1`，真实 Windows 回归按 `launcher/tests/run_tests.ps1` 串行执行。

```text
node --test tools/map-foreground/test.cjs
node tools/map-foreground/build.cjs --check
dotnet run --project launcher/tests/MapForeground.Portable/MapForeground.Portable.csproj --configuration Release -- .
```

Host 无 Windows 依赖的目录、投影和真实模板逻辑由 `launcher/tests/MapForeground.Portable/` 下的项目验证；它不加载 D3D、WGC 或真实 Flash，不代签 Windows 集成。测试覆盖失败资源、未知配置、重复标识、层序、派生漂移、重复生成、暂停／转场／身份门的相应边界。

实机继续回归四个已配置房间、原始 92 式地图和未配置关卡，重点验证暂停恢复、地图切换、精确帧失配、缺图／坏目录回退、原生 HUD 可读性与灯光锚点。非战斗如没有可信画面身份，仍保留 Flash，不能为了显示装饰猜测邻帧。固定遮挡后续接管必须先证明顺序等价和可恢复交接；当前没有隐层握手，因此失败时不会出现旧层已消失的半接管状态。

旧层收益在同一设备／输出档／同一场景分别测原版、同父容器同深度缓存、同层位图、原生候选和无前景；未证明收益超过重复噪声就保留旧层。无前景及缓存／原生实验只在隔离候选开展，不改真实存档。SVG 准备件与现役 Flash 转换器存在渐变／纹理实现差异，必须做真实像素对照，不能拿源尺寸和离线 hash 代替等价性结论。

`CF7_FOREGROUND_OFF=1` 关闭原生可选层。`CF7_FOREGROUND_DIAGNOSTICS=1` 开启既有低频异步 GPU 查询；`map_foreground_` 日志按 samples 递增去重，gpuUs 只覆盖前景绘制，不是整帧成本。记录设备、窗口尺寸、画质档、源帧时间和是否同时录屏；`migration.json` 明确保留所有未验证项。
