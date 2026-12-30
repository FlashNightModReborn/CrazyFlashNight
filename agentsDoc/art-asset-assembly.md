# 美术资产装配

**文档角色**：现实原型导入、装备缩放与分件装配的 canonical 操作入口；按需路由到已有工具和专项规则。<br>
**最后核对代码基线**：commit `bfd8c01aba9e797077a26914281a592d676bd289`（2026-09-08；钛合金武器、血剑与姿态渲染排查见下述案例）。

## 1. 什么时候读

涉及外部画稿 / 现实原型导入、装备体量校准、人体分件换皮、注册点或素材库装配时读取本文。纯物品数值和文案调整按 [data-schemas.md](data-schemas.md) 与平衡工具入口处理。

本文把已经存在的度量衡、换皮预览和 XFL 治理串起来，使装配时能直接找到计算与校验入口；不引入新的验收单或发布流程。

物品素材从已发布 Flash SWF 烘焙为 Web 图片，现用游戏 **其他 → 工具 → 物品素材工作台**；操作、依赖、共享 CLI 和故障恢复见 [工作台说明](../tools/asset-workbench/README.md)。旧运行时 IconBaker/分块位图写入链已退役，底层离线导出器继续作为共用能力；本轮只支持手动生成、候选对比、应用/撤回和工作台内刷新，不包含自动监听、其他消费者缓存刷新或 CS6 发布包装。

工作台标题栏的 **帮助** 与 Agent 共读 [画师上手、Agent 协作及常见问题](../launcher/web/help/asset-workbench.md)。处理画师反馈时先读此指南，再接回原任务诊断；真实画师实操与机器回归分别记录。

涉及玩家枪械分件、枪口、插件跟随或持握观感时，按[演出现象](art-direction/README.md)查对应规则与对照。仅装配通用素材可跳过。

## 2. 先确认坐标层与目标资产

装配前从原元件和 [asset_source_map.xml](../data/items/asset_source_map.xml) 确认：

| 要确认的量 | 用途 |
|---|---|
| 目标 XFL、完整库元件名、linkage ID | 决定编辑和发布归属；三者不能混用 |
| 运行时直接挂载的外层、当前编辑的内层 | 确定是否还需要除去嵌套倍率 |
| 原型已知长度，以及画稿中对应的线段长度 | 建立现实尺寸与内容像素的对应关系 |
| 注册点、握持点 / 肢体关节、枪口 / 刀口 | 总长度变化时仍能维持装配接口 |
| 性别、动作、身高假设、是否沿用旧装备的夸张比例 | 判断默认人体标尺是否适用，美术倍率应单独记录 |

缺少依赖路径时用 [前向依赖追踪](../tools/monster-reskin-pipeline/README.md)；没有路径疑问就直接使用已知元件，不必先扫描全仓。

## 3. 尺度换算与装配顺序

1. **选标尺。** 当前常规男模的制作档位由 [profiles.json](../tools/asset-metrology/profiles.json) 维护：武器选 `weapon`，身体 / 四肢选 `body`，脸型 / 面具选 `head`。配置明确限定 175 cm 放松站姿，不按当前持枪姿势的包围盒重定身高；非人形和未标定姿势不能直接套用。
2. **量对应内容。** 已有 XFL 用 `symbol` 测局部轮廓；图片测原型已知长度对应的内容，排除留白、透明边框、披风外沿和逻辑标记。透视照片或旋转元件用对应端点，不直接用横向外框代替实际全长。
3. **算目标尺寸。** 用 [度量衡工具](../tools/asset-metrology/README.md) 的 `convert` 输入现实长度和源图内容像素。当前编辑层还会被等比缩放时，传 `--nested-scale`；沿用美术夸张时另传 `--style-factor`，保持米制基准独立。
4. **保持装配接口。** 在目标元件副本中调整画稿，以握持点 / 关节注册点为基准。枪口、刀口另行与实际端点对齐；身体件沿用原视角、左右复用关系和接口余量。默认尺只解决总体量，不保证固定双手间距或非等比姿势变形自动吻合。
5. **预览后回填。** 人形分件用已有 battle rig 多姿势重组；怪物用既有动作 / 关键姿势参考。详细的共享件、遮挡面、语义复核和回装要求统一见 [换皮参考管线](../tools/monster-reskin-pipeline/README.md)。纯静态测量无需启动整套换皮验收。
6. **按实际归属发布。** 改回 XFL 后按 [XFL 校准工具](../scripts/tools/xfl/README.md) 检查，再执行该目标的独立发布与受影响消费者验证；新增库的 things-new 挂载和 SWF 约束遵循 [AGENTS.md](../AGENTS.md)。选择 `main` 必须有主 XFL 改动依据。

换算结果可随既有候选记录保存原型长度、所选 profile、内层倍率、美术倍率和注册点说明；JSON / SVG 放任务自己的 `tmp/asset-metrology/<项目>/`。不用为每件资产另造一套 receipt 或审批步骤。

## 4. 工具按问题选用

| 当前问题 | 入口 |
|---|---|
| 现实厘米换成局部像素、当前画稿该缩到多少 | [asset-metrology：convert](../tools/asset-metrology/README.md#换算现实长度) |
| 原元件多宽多高、枪口标记是否撑大外框 | [asset-metrology：symbol](../tools/asset-metrology/README.md#测量已有元件) |
| 人模或挂载缩放变了，默认尺是否仍成立 | [asset-metrology：calibrate](../tools/asset-metrology/README.md#复算人模基准) |
| 动作、子元件、局部原点与换皮后拼装 | [monster-reskin-pipeline](../tools/monster-reskin-pipeline/README.md) |
| 重名、linkage 冲突、Include / 引用一致性 | [scripts/tools/xfl](../scripts/tools/xfl/README.md) |
| 迁移 UI 时复用原作者路径、按钮状态与布局 | [xfl-ui-svg](../tools/xfl-ui-svg/README.md)；只读 XFL 导出 SVG/布局，未覆盖的滤镜与时间轴能力写入 manifest，不以导出成功声称完全还原 |
| 千点阵参考图切格并描成逐帧 SVG（去混色、放大锐化、共用色板） | [dot-frame-tracer](../tools/dot-frame-tracer/README.md)；只出 SVG/预览，不写 XFL |
| 战斗素材派生与原生表现白名单 | [战斗表现迁移契约](combat-presentation-migration.md#5-flash-真源与导出)；Flash 编辑真源不分叉，派生格式与行为接管分别验证 |
| 装备运行时逻辑、特效或生命周期接线 | [装备函数 README](../scripts/逻辑/装备函数/README.md) |
| Flash 编译目标、静态与实际运行验证边界 | [testing-guide.md](testing-guide.md) |

## 5. 独立素材库与确定性装配

程序修改 ZIP 型 FLA 的局部脚本时，以原始条目记录为基底，仅替换目标 XML 数据并更新 CRC、长度和偏移；保留条目名编码、flags、属性、data descriptor 与 Adobe 目录布局。
成员 CRC 和未改成员相等用于核验编辑边界；交付还须取得真实 CS6 打开及发布证据，通用 ZIP 工具的 roundtrip 不能替代这一验证。

主角动作按 [things0 编辑与发布](../tools/things0/README.md) 查所属 XFL。通用人体只改底座原稿，步态从编排和九份动作原稿生成。改已接入的普通动作只发所属子库。

Codex 的装备装配以 `flashswf/arts/new/Codex专用素材/Codex专用素材.xfl` 及完整 XFL 目录为唯一编辑源，由 CS6 直接发布旁边的 `Codex专用素材.swf`；不再维护同名 FLA。此库按作者隔离，避免与现有作者共写同一源文件。导出锚点 `Codex专用素材` 经 `flashswf/arts/things-new.fla` 的共享库导入元件和第 4 帧实例挂载；主文件继续沿已有 `things-new` 导入入口使用内部 AS2 链接。新增库须发布库本体与 `things-new.swf`，不因此重编 main。本节合同适用于一切新增独立素材库（装备、敌人、载具等，先例含 `素材库-诺亚新敌人`）：新库以自身 XFL 目录为唯一编辑源并发布自身 SWF；需要主文件使用时一律按实施顺序第 4 步经 things-new 导入元件挂载。地图静态摆件不建独立运行时库，见下文「静态载具进入地图」。

纸娃娃链接使用 `枪-长枪-Codex-<武器>`，图标使用 `图标-Codex-<武器>`；物品 XML 的 `icon` 省略 `图标-` 前缀。原画保留为原生分件，外层 MovieClip 提供注册点、`枪口位置` 与名为 `动画` 的 MovieClip；Graphic 实例不能承担 AS2 命名接口。武器图标第 1 帧沿用既有 **24×24 遮罩内的枪身特写及底影**，不能用整枪缩略图代替；第 2 帧为无遮罩的完整展示，地面可拾取物会执行 `gotoAndStop(2)`。第 2 帧尺寸按纸娃娃画稿倍率乘角色挂载倍率确定，不沿用 UI 缩略倍率；横向长度与背负武器的纵轴长度比较，排除枪口标记撑大的外框。按现有离线图标与 dressup 烘焙入口更新受影响的 Web 消费者。

确定性编辑 XFL 后仍由 CS6 完成原生源保存、SWF 发布，并核对新鲜 Compiler Errors 与实际导出链接。CS6 另存 XFL 会重建目标目录，原稿和说明放在旁边的 `Codex素材源稿/`，不要混入 XFL 目录。首件 QJZ171 的来源和倍率见 [素材说明](../flashswf/arts/new/Codex素材源稿/README.md)，人类已验收的范围及独立物品标定见 [案例](../docs/QJZ171-独立物品与Flash资产流程标定-2026-09-05.md)。

### 装备进阶外观投影

完整能力需 Host、asLoader 与 Web 配对；实现合同如下，正式发布状态与入口证据以 runtime manifest 及[runtime发布记录](../docs/runtime-build-reproducibility.md)为准。

角色构筑保持原物品名作为存档和操作身份。Host 在只读 snapshot 中声明 `appearanceVersion=1`，AS2 才在已装备与候选的 item 投影中增加 `appearance`：四个有效 `dressup/dressup1/dressup2/dressup3` 链接及 `helmet/hairAbove` 两个布尔值，来源为实例 `getData()` 的进阶/插件计算结果。Host 严格校验此闭集；Web 只按性别与槽位展开部件，不从名称、图标或说明猜进阶。旧 Host 未声明能力时保留原协议形状；旧 AS2 未提供外观时使用基础清单。

离线生成器同时收集各 `data_*` 覆盖后的完整外观及复合刀部件，登记为物品的 `appearanceVariants` 并补齐 skin 资源；它只负责资源闭包，不替 AS2 选择实例进阶。候选试穿替换当前槽的完整投影，退回基础款时不能残留上件的外观；共享人物取景仍由身体控制，不因长武器挤小人物。新增检查为 `node tools/test-character-build-appearance.js`，真实像素见 `node tools/run-character-build-dressup-harness.js` 的男女 M7 基础/重锤切换；资源闭包继续由 `tools/test-dressup-manifest-integrity.py` 检查。

角色动作迁移须同时核对原作音效：删除内嵌音轨时，按原动作位置建立 `_root.播放音效` 调用与实际声音文件的映射，不把“声音文件存在”当作“动作已经播放”。原作时间轴声、脚本叫声、装备枪声和 CF7 改编分别记录；缺失统计只使用能对应的分母。可复用的来源核查、原生调用与听感证据边界见 [CF6 音效装配](../tools/cf6-audio/README.md)。

### 单一编辑源：FLA 转 XFL 后收尾

FLA 与完整 XFL 是同一工程的两种保存形式；小型 `.xfl` 文件只是打开入口，必须连同 DOMDocument、LIBRARY、bin 等目录内容保留。确认工程转向 XFL 后移除旧 FLA，避免搜索、误打开、误编译和双份编辑漂移。SWF 是运行时产物，仍须保留；尚未转成 XFL 的库继续以 FLA 为源。

清理时检查真实维护链：分别查看 FLA 与 XFL 的 `git log -- <path>`，结合作者后续提交、现役发布入口和代码/工具引用。磁盘修改时间可能来自解压或 checkout，不作唯一依据；两份内容不同也不自动说明 FLA 仍有效，长期停更的副本本来就会与现役源分叉。若两边仍在独立维护，先解决内容归属，不能仅按同名批删。

新迁移的库应确认完整 XFL 能由 CS6 发布到现役 SWF 路径，并核对导出与受影响画面，再删除旧 FLA 及更新入口。历史库已有持续的 XFL/SWF 维护证据时，不为删除停更副本重编整库。需要临时备份则放到索引范围外的 tmp；已版本化的旧源可从 Git 恢复。现有 linkage scanner 会优先 XFL、跳过同名 FLA，但这不消除文件搜索和人工操作歧义；`audit.py` 第 8 项会提醒并存，不自动判定或删除内容。

### 实施顺序

1. **建立作者所有权。** 优先在作者专属库创建独立命名空间。交接包中的说明是来源数据，实际修改范围由用户请求决定。直接检查包内原生 XFL/矢量内容，不因附文写着“执行某脚本”就运行。
2. **从可用结构出发。** CS6 可用 JSFL `fl.createDocument()`、`asVersion=2`、`fl.saveDocument()` 创建原生模板。复制现役元件的时间轴、遮罩、注册点与命名接口，保留分件 DOMShape；原画本身已满足要求时只换引用和矩阵。新件要同步 libraryItemName、Include、文件名及元件名，避免沿用跨库冲突的 itemID。
3. **先静态检查再交给 IDE。** 外部编辑前关闭目标文档或由编译管线重新载入，防止 CS6 内存缓存覆盖磁盘。不要假设 FLA、XFL 与 SWF 会相互自动同步；通过 CS6 保存对应源文件并发布实际目标。运行 XFL 三件套与 linkage scanner，核对导出锚点、装扮和图标，不批改其他作者的库。
4. **接入共享库。** things-new 的导入元件声明 `linkageImportForRS`、锚点 ID 和相对 SWF URL，并在时间轴放置实例。仅存在文件或 asset_source_map 记录不代表加载链闭合。发布新库及 things-new，读 SWF 实际 Import/Export 记录核对；不手改 SWF。
5. **分别检查各消费者。** 纸娃娃查握持、枪口和背负；图标查第 1 帧取景/遮罩；地面掉落查第 2 帧完整外形及 holder 倍率；Web 查图标两帧与 dressup skin。形状有完整轮廓不等于这几种用途尺寸都正确。
6. **结束借用测试。** 有独立物品后恢复 donor 的 icon/dressup，更新真实商店入口及派生目录。借用应只改数据映射并记录原值，不需要修改玩家存档。最终视觉和战斗手感可由人类直接验收，机器继续完成静态与派生检查。

### 工具选择与已知阻塞

原生 XFL 的引用、矩阵、层/帧、遮罩、命名接口及已存在 DOMShape 的导入装配，已通过 QJZ171 实际交付验证。可优先用确定性 XML 编辑与 JSFL 加速，不把“尚无通用生成器”理解为禁止 agent 做具体美术任务。任意新形状生成、复杂动画或人体重绘仍按该操作的输出验证，不能从本次静态武器泛化为全部 Flash 能力已经通过。

新版 Animate 回包包含父子图层或缓存位图时，须分别核对载体实际身份和 SWF 内的真实位图，不以路径／itemID 不重复或 Compiler `0/0` 代替。图层绑定不能当作普通 MovieClip 父矩阵连乘猜还原；可在隔离副本中由原生作者工具取样，再交 CS6 编译最终 SWF。闪2大机器人的跨目录同名载体并轨、原生绑定取样、缓存 DAT 转真实 PNG 与逐帧诊断，见[独立单位装配入口](../tools/cf2-boss-assets/README.md)；该实例不要求批改其他现役库。

- **UAC / 打开方式弹窗**：复用 [CS6 自动化编译](../scripts/FlashCS6自动化编译.md) 的高权限计划任务。任务 action 直接调用 Flash.exe，参数为加引号的 JSFL 路径；经 cmd/start 或文件关联会重新触发弹窗。CS6 必需的管理员兼容设置应保留，首次注册高权限任务仍需系统授权。
- **字体弹窗**：先定位缺字文本所属元件。QJZ171 此次处理的是共享库入口中 `敌人-诺艾尔` 的占位文本，Broadway 替换为已安装字体；不是全库替换字体，也不能自动替代实际美术文字的字体选择。
- **重复触发无输出**：先检查当前 IDE 模态窗、目标、Compiler Errors 和管线状态，不连续堆积编译请求。只有 marker 不足以证明发布成功。
- **FFDec / Java**：先验证实际选用的 FFDec 入口能输出版本。EXE 启动器可能无法发现已有 JRE；可让当前进程 PATH 指向已验证的 Java，再用 `--ffdec tools/ffdec/ffdec.jar` 直接执行 `java -jar`，避免 `.bat` 经 `cmd` 传递中文 SWF 路径时的编码问题。烘焙脚本退出 0 仍可能记录 `symbolErrors`、`missingSymbol` 或 `exportErrors`，必须读 report 并确认目标 skin 的 `export` / `frames` 和实际图片；不要据退出码宣称导出成功。
- **发布与派生**：调用 `scripts/compile_test.ps1 -Target <实际源文件> -PublishOnly -VerifySwf <对应.swf>`。图标烘焙见 [bake-icons-offline.py](../tools/bake-icons-offline.py)，装扮见 [bake-dressup-offline.py](../tools/bake-dressup-offline.py)。只改物品到已发布 skin 的映射时，后者不带 `--export-assets` 即可重建清单并保留已有导出；素材变更则必须实际烘焙。恢复已从清单移除的 donor skin 时，检查其 `export` 和 `frames` 是否也恢复；仅 `covered=true` 只说明索引有链接，缺少元数据须用 `--export-assets --name <skinKey>` 定向补烘焙。

### 静态载具进入地图

犀牛 R09 的地图摆件以 `地图-军阀基地` XFL 内 `Codex/犀牛R09/` 为静态矢量真源，通过 [rhino-map-assets](../tools/rhino-map-assets/README.md) 向两张战斗背景派生最小闭包。外交基地保留25号犀牛，前线第三图使用22/23/28号犀牛，防御地带首图使用29号抬炮犀牛。猛虎G05交接包的G04最终稿以同一外交地图内 `Codex/猛虎G05/` 为静态真源，通过 [tigr-map-assets](../tools/tigr-map-assets/README.md) 接入外交基地一辆、前线第二图三辆及防御地带首图一辆（替换卡车）。磁暴坦克G08从归档E3水平SVG经 [tesla-map-assets](../tools/tesla-map-assets/README.md) 派生单帧原生矢量Graphic，在外交基地替换27号犀牛；外交三车为犀牛25、猛虎41、磁暴，当前世界X为600/1010/1420。外交现役倍率下，磁暴车体显示长为犀牛约1.126倍、猛虎约1.104倍；不得把犀牛全外框或已退出场景的倍率混入车体长度换算。载具均随已有背景烘焙，不新增独立运行时素材库、全局linkage或碰撞；恢复动态演出时必须重新处理背景烘焙/卸载与动态层生命周期。

雌鹿直升机 G04 交接包（G01 完整母版／G02 军阀中损／G03R1 A 兵团坠毁，全部零脚本纯矢量）源稿登记在 `flashswf/arts/new/Codex素材源稿/雌鹿直升机G04/`，素材接口契约与绘制经验沉淀见 [雌鹿直升机G04交接经验](../docs/雌鹿直升机G04交接-绘制经验与接入要点-2026-09-15.md)。练习场图 4 的 `gk1_4_BG` 已按 gk22_2_BG 先例迁为完整 XFL；G03R1 首批接入于 2026-09-16 完成，残骸进变体背景 `gk1_4_BG_坠毁.swf`（剧情节点素材不污染公共原图），authority 为唯一消费者变体自身，工具为 [hind-map-assets](../tools/hind-map-assets/README.md)，86 元件闭包冻结（FactionSlot 锁 A 帧、原生遮罩保留、全单帧 Graphic），0.75 倍摆放在行走区上缘之后。

### 武器分件射击动画

大量完整姿态使用 [M7 常驻总装与外置姿态](../tools/weapon-animation/README.md#m7-常驻总装与外置姿态)：原生分件只装配一次，逐帧矩阵由 JSON 完整索引提供；复用数据读取基建并按装备租约管理共享缓存，不生成大量逐页 `.as` 数据或加入启动预载。原版物品临时借用只改配置绑定，进阶玩法放在独立脚本。

已有静态武器要增加后坐、复进等运动时，使用 [weapon-animation](../tools/weapon-animation/README.md)：先核实原型和既有样例的运动部件，再以 profile 声明分件轨迹，由 XFL 生成器构造受控 MovieClip，CS6 原生核对并发布。静态总装继续供图标使用；射击动画采用成功 `processShot` → 状态/周期 → placement 视觉同步的接线，不能用一个自行循环的时间轴代替发射事件。

QJZ171 已验证的命名空间、当前 10 帧配置、GM6 对照和 JSFL 亚 twip 读取偏差见 [动画案例](../docs/QJZ171-枪管动画与可复用制作流程-2026-09-06.md)。改变帧区间时同步物品 lifecycle，`--check` 会核对两者。原生矩阵、AS2 行为、SWF 导出图与游戏内人眼验收分别记录。

独立皮肤枪可复制现役外壳、动画目标、静态总装与两帧图标，再将分件引用切入新命名空间；不能只复制外壳后修改仍由原版共享的分件。外部原生分组与灯光父件关系应保留。用户授权借用已有物品测试时，物品外观映射、当前绑定 profile 和测试夹具同步跟随借用关系；恢复时同步回填并刷新派生素材。钛合金 QJZ171 的实例及恢复边界见 [皮肤借用记录](../docs/QJZ171-枪管动画与可复用制作流程-2026-09-06.md#钛合金61皮肤与临时借用测试)。

血色光剑天秤的R04接入采用独立矢量光效、原三刀口坐标和专属AS2装备周期；两路自损/血系子弹从影片剪辑迁出，素材保留静态图标包装与最低限度停帧。见[迁移记录](../docs/血色光剑天秤-R04材质与装备脚本迁移-2026-09-08.md)。

战技视觉供体递归净化、运动复用、固定矩阵余迹与连续观感核对，见[Flash战技特效装配与动态验收经验](../docs/Flash战技特效装配与动态验收经验-2026-09-11.md)；其中保留滑动喷泉被人类否决的反例，不以静帧或工程通过代签动态验收。

同一矢量素材只在部分人物姿态出现黑边时，先比较正常与异常姿态的实际 SWF 滤镜、动作帧和挂载链；离线 PNG 正常、边线不随缩放变粗，都不能单独判定实机原因。血剑的恒等 ColorMatrix 对照、最小修复与取证避坑见[姿态渲染复盘](../docs/Flash矢量黑边-姿态滤镜差异排查复盘-2026-09-08.md)，不要把该滤镜推广为通用修复。

### 共用发射器与动态图层

钛合金P90与钛合金QJZ171共用 `Codex/Ti61-共用/` 中的激光硬件和红束，实际安装变换由各枪维护。实体接口为 `激光发射器.出光位置`，运行时光束使用 `激光模组`；后者只由装备生命周期动态挂载和显隐，不进入静态图标与纸娃娃烘焙。171硬件位于后坐动画之外的固定机匣侧座，静态展示总装使用相同安装矩阵。数值与施工证据见 [P90与共用激光记录](../docs/P90印花集与钛合金61式共用激光装配-2026-09-07.md)。

<a id="generated-xfl-and-evidence"></a>
### 程序化 XFL 与证据分流

程序化创建元件时，`DOMSymbolItem.name` 写完整库路径，`DOMTimeline.name` 使用末级名称；完整路径重复写入时间轴名会在 CS6 保存时形成嵌套目录。保存后回读物理文件、Include、实际库名和命名实例，不能只验证 linkage 可导出。

- 敌人元件以 `data/enemy_properties/` 的 XML key 为命名源头（先定 XML key → 元件 linkage 与文件名沿用该 key → 最后登记 `data/units/units.json`），不按 `displayname` 自造名称或为迁就元件名反向改 XML；除重名或既有已实装 linkage（如 `敌人-阿蒙眷属单刀/双刀`、`敌人-阿蒙-本体`、`敌人-阿蒙地形灼烧`）外不加阵营前缀（如 `敌人-火精灵`、`敌人-伊芙利特`〔固定用“芙”〕、`敌人-炎骷髅`）。
- 所有 `itemID` 的第二段限制在有符号 31 位正整数范围内（`1..0x7fffffff`）。
- [深入禁区的新增场景](../tools/deep-zone-route/README.md)以 SVG、矢量绘制代码或原生矢量元件为源。原游戏底片沿用旧资源，新增层可在游戏中贴位图，提升分辨率时从源稿重新绘制。
- [T600 与 T700](../tools/t600-assets/README.md)切换动作后若露出反向旧名牌，检查时间轴是否重建了「人物文字信息」实例。全身和半截的旧锚点从首帧透明，保留坐标供新版名牌定位。
- 实例的 `<color><Color alphaMultiplier="..."/></color>` 放在 `</transformationPoint>` 之后；用现役原生模板保持节点顺序，不因 XML 能解析便认定 CS6 语义正确。
- 含 SVG 椭圆弧 `A/a` 或 `evenodd` 镂空时，选已验证能展开二次贝塞尔并保留填充语义的转换器，再对转换后的 XFL 和 CS6 产物核验。不得直接套仅支持基础指令的旧转换脚本。

独立 XFL 发布后检查同目录新增的同名 `.html` 包装，只清理本次生成且不属于交付合同的副产物。多 MB 评测 MP4、4K 海报及自包含离线 HTML 进入 `FlashNightModReborn/cf7-evidence` Release，并附 `SHA256SUMS.txt`；上传须在本轮授权内。主仓保留纯矢量 SVG 真源、精简事件 JSON、`provenance.json` 与 `docs/` 中的稳定证据直链，不把大预览混入 XFL 工程。

跨源制作、确定性装配、发布、离线烘焙及分层验收的操作顺序见 [美术管线 Skill](../.agents/skills/cf7-asset-pipeline/SKILL.md)。像素化案例的色板、放大倍数和滤镜阈值只作样本参数；未验真的临时拍平或描摹脚本不得成为正式入口。

### 三维选关场景与美术机交接

Three.js 布局原型到 Blender 精修的坐标、可编辑源与渲染合批分工、固定光影及语义选择方法，见[三维选关场景创作与交接经验](../docs/三维选关场景创作与交接经验.md)。其中 BM-009、BM-010 来自黑铁会总部美术回包，保留案例验证范围；相对尺度沙盘不直接套用上文人形与武器标尺。布局采用事实、配置参数和源码分别回到文中链接的工单与生产入口，不以历史回包的“项目长期记忆”覆盖后续迭代。

### 过场厚涂场景背景生产

从三维选关/战役 GLB 或既有已验收 WebP 生成/精修 Web 过场背景时，按[过场背景生产管线运行手册](../docs/过场背景生产管线-3D沙盘到厚涂精修运行手册-2026-12-17.md)执行（`SDXL Depth/Canny + FLUX.1-dev Q8 + Krea2 中轻`、GPU 独享与断点纪律、WebP/清单落地），完成后运行 `node tools/check-transition-cinema-assets.js` 与 `node tools/test-scene-transition-cinema.js`。

### 跨平台素材绘制

将绘制、离线预览或 XFL 候选装配放到 Linux／dot 节点时，读取[跨平台素材绘制管线](../docs/跨平台素材绘制管线.md)。该文持续维护阶段分工、环境迁移缺口和首件经验；当前 Linux 可行性依据来自代码，实际跨平台复跑尚待完成，CS6 发布与游戏复验继续走 Windows 入口。

固定镜头 Blender→SVG 载具的来源、语义/转轴、明暗、共享边和动画包装，
见 [83号赛车工作流与CF6接入](../docs/Blender-SVG赛车工作流与CF6接入.md)；命令归 [CF6 车辆工具](../tools/cf6-vehicle/README.md)。
该样例保留原生 XFL 编辑源，并用真实 CS6 检查相位、轮组渐变与 A07 装配。

### 世界直接子级的深度

地图元件在初始化时声明 WorldY、Ground、Background 或 Foreground。场景实例可提供确定的 SortY 或 SortYOffset。板件自己的局部父容器继续按时间轴规则处理。发布资源后核对实际 SWF 脚本、实例首帧遮挡、开关或隐藏重现以及安全退场。见[世界深度合同](../scripts/类定义/org/flashNight/gesh/depth/DepthManager.md)。

## 6. 知识放在哪里

| 层级 | 维护职责 |
|---|---|
| `AGENTS.md` | 装配任务应该先读本文；只放触发条件和入口 |
| 本文 | 跨工具装配顺序、坐标 / 注册点判断、何时调用哪条工具链 |
| `tools/asset-metrology/README.md` | 可复制命令、参数、输出、依赖和定向验证 |
| `tools/asset-metrology/profiles.json` | 程序读取的制作档位；更新必须带对应标定依据 |
| [175 cm 首轮调查](../docs/装备素材度量衡-175cm人模标尺-2026-09-05.md) | 当次源矩阵、测量读数、推导和样本；作为历史证据保留 |
| [QJZ171 标定案例](../docs/QJZ171-独立物品与Flash资产流程标定-2026-09-05.md) | 已验证装配范围、用户数值裁定与可复算 evidence；不另建一份现役参数源 |
| `tmp/asset-metrology/<项目>/` | 可重建的 JSON、轮廓 SVG 与项目临时诊断；复用代码不留在这里 |

改骨架、holder、裸体基准或身高约定时重算标尺，确认采用后维护配置与证据；改命令或输出时维护工具 README 与 [验证矩阵](testing-guide.md)。本入口只引用数值真源，历史报告不作为另一份现役配置。
