# 主角动作的编辑、发布与复核

先按导出名找工程。`flashswf/arts/` 下面，每个 XFL 文件夹和同名 SWF 平级。源路径与挂载名见 [modules.json](modules.json)，原导出和私有副本清单见 [actions.json](actions.json)。

| 要改的内容 | 工程 | 清单键 |
|---|---|---|
| 主角编排、公共肢体、基本款、四种持枪体、NPC | `things0` | `base` |
| 统合 61 血剑、摇滚女皇、相关专用图标和特效 | `new/things0_codex` | `codex` |
| 兵器攻击容器 | `new/things0_weapon` | `weapon` |
| 空手普攻、手枪搓招及副手版本 | `new/things0_unarmed_gun` | `unarmed` |
| 通用技能容器 | `new/things0_skills` | `skills` |
| 通用战技容器 | `new/things0_arts` | `arts` |

旧的取证报告和代码注释可能保留原目录。查现行来源可在 `data/items/asset_source_map.xml` 按导出名定位，或用 `python -B -m tools.things0.check --report tmp/things0-owners.json` 读取 `exportOwners`。例如射击周期历史清单里的后跳射击属于 `unarmed`，追猎射击属于 `skills`。

## 只改一招

建议在仓库根用 Python 3.12 和 lxml 6。CS6 整库保存会重排许多没有手改的向量边。只改现有招式时，先取一份带记录的编辑副本。

~~~powershell
python -B -X utf8 -m tools.things0.edit begin 手枪搓招容器-后射
~~~

1. 用 CS6 打开返回的 `open`，在库中找到 `symbol`。编辑关键帧，保存并关闭。保留本次 `id`。
2. 使用下面的首条命令预览。把 `EDIT_ID` 换成返回的十二位标识。对照 `candidate` 和 `backup`，确保保存的正是要改的动作。必要时重新打开副本核对改动是否真正写入。
3. 查看 `otherSymbolChanges` 中的未回收改动，特别是 `affectedExports` 列出的其他动作。只改根元件时执行第二条。若同时改了本地子件，默认写入会停止。用 `--include "元件完整库名"` 逐项选取依赖，可重复指定。用 `--root-only` 只回收根元件并将其余改动留在副本。
4. `private-originals` 保留入选子件备份。共享镜像、其他导出、外部改动、新注册或改名需在所属原稿处理。CS6 保存整库留下的缩进、选择状态和时间戳变化不会触发批量回收。

~~~powershell
python -B -X utf8 -m tools.things0.edit collect EDIT_ID
python -B -X utf8 -m tools.things0.edit collect EDIT_ID --write
powershell -NoProfile -File scripts/compile_test.ps1 -Target flashswf/arts/new/things0_unarmed_gun/things0_unarmed_gun.xfl -PublishOnly -VerifySwf flashswf/arts/new/things0_unarmed_gun.swf -TimeoutSeconds 600
~~~

该命令检查原件身份、并发编辑、注册项、已有依赖与共享副本，原始 XML 留在 `tmp/things0/edits/EDIT_ID/original.xml`。同一次修改重复回收不会再写入。分支提交时只带实际改动和对应产物，工作副本无需提交。手工改规范 XFL 的一个 XML 也可直接发布所属库。

## 成套修改和公共原稿

- 私有元件在所属 XFL 维护。`actions.json` 中 `mirrors` 列出的共享副本只从底座生成，保留父链、实例事件、性别回退和基本款，去除重复导出。`references.py` 列出的少数私有图形用于稳定 CS6 的形状合并。请保留锚点首帧的 `stop()` 和后续编译引用帧。
- 改共用件先改 `things0` 原稿，再运行下面的同步。默认只检查，`--write` 列出受影响的 `republish`。同时重发底座和所列子库。局部同步用 `--module unarmed`，交付前检查全组。意外更改过的私有副本会使写入中止，应保留现场并与原稿核对。
- 添加动作时先查 [所属规则](modules.json)，注册唯一元件及其依赖，编辑相应库锚点的后续引用帧，维护原导出保护清单。新增私有副本需记录底座来源、独立 itemID 与投影摘要。动作的动态特效也应核对实际所属库。
- 标签、控制层和非步态状态的可编辑源为 `things0/LIBRARY/主角动画层/主角状态编排.xml`。九份动作原稿和矩阵见 [gaits.json](gaits.json)。修改它们后重新生成 `主角-男` 及空手、兵器、手雷三个步态元件。保留四份静态持枪原稿，见 [CFN-107 美术说明](../../docs/reports/CFN-107/ART_WORKFLOW.md)。

~~~powershell
python -B -m tools.things0.locomotion --write
python -B -m tools.things0.sync --write
python -B -m tools.things0.check --sources-only
~~~

步态层沿用原来的直接 `unit.man`，保留同族站走跑期间的实例与装扮。跳跃、受伤、倒地、起身和交互保留原生关键帧，持久枪身及其回退继续通过现有路由。不要再增加一层父节点或第二个逐帧输入控制器。

步态转发覆盖九段的全部外层帧，便于按数字跳转。同段继续原姿势，跨段才重新选取。装扮挂载时从所属步态记录帧范围，过期的延迟通知会被丢弃。快速换招的首帧中，按名称读取的 `man` 可能仍是上一个实例。观察动态动作应先读深度 0，原生放置的动作仍走时间轴。旧动作在卸载时可能暂留在原生时间轴下限以外。只有新步态属于当前单位、帧范围有效且显示列表与挂载记录一致时，才清退这个旧分支。保留同一动作内多个挂点的独立引用。

## 音频边界

[音频登记表](audio-plan.json) 保留 41 个媒体项的源文件与缓存摘要、29 处原时间轴音和 24 个旧断链位置。帧号从 1 开始。命令 `python -B -m tools.things0.audio --inventory tmp/things0-audio.json` 可重建明细，含公开动作、仅注册稿、未注册稿、语音表、空值及动态表达式。它能核对可静态解析的 ID。动态武器配置和最终混音仍需实机检查。

- 一文字落雷 F26、被击飞击倒的「空中受身反制刀」起手 F120、刀剑乱舞 11 处在原图层和原帧通过 `_root.播放音效` 触发。战技请求只认当前深度 0 的 `man`，避免同路径旧实例在卸载期间补响。受身仍使用时间轴位置。暂停或退出动作时不补播。刀剑乱舞常规路由在 F52 移除动作，F53 收刀仅在保留动作时触发。该音没有前移。
- 外置文件使用新名字。战技的四份原音取自 `things4`，逐份对过缓存 PCM。击倒使用 `sound210.wav`，旧内嵌 MP3 另有 1,677 个采样的起始补偿。直接复用未裁切的同载荷 MP3 会迟约 38 ms。
- `重武器.wav` 按同名源补齐。空手跑攻、兵器跳跃分别使用已存在的 `sao_1.wav` 和 `重劈.mp3`。迅驰腿 F52 采用现有同音名 `狂瀑顶.wav`，保留原调用名供复核。没有新增全局别名。
- 换弹四个上身的 12 处和 `CFN107/ReloadSounds` 的 4 处使用同源 WAV 的独立 ID。槽 2、3、5、6 对应 `sound148.wav`、`sound635.wav`、`sound641.wav`、`sound642.wav`，槽 4 沿用 `子弹上膛.wav`。上膛的长枪上身 F64 和槽 4 都在帧脚本再次检查暂停，覆盖驱动推进后才暂停的时序。攻击模式切换 F9 仍走原路径。不要手改声音槽。修改上身须与 `tools/cfn-107/reload_tracks.py` 的白名单、事件位置和生成计划一起检查。槽 1 是静音停帧，允许打断后再次进入同一格。枪械驱动继续决定何时跳过上膛音，不改变弹药提交位置。
- 29 处原时间轴事件都已迁移。六库发布文件保留五个公开声音名，禁止仅根据文件名替换 `9mmclip2.wav`。检查会拒绝新增的内嵌触发与流式音频块，比对保留声音的压缩内容、采样和公开名，核对脚本音的所属时间轴长度、帧、ID 及暂停条件标识。使用 `python -B -m tools.things0.audio --inventory tmp/things0-audio.json` 区分已经发布的动作和编辑源中仍存在的未使用事件。
- 发布前只有声源、缓存与登记信息全部匹配，才允许单独对齐落后于原音的缓存修改时间。此操作在编译锁内执行，不改内容。真实改音先在副本核对声源、采样数、缓存与服务文件，再同步维护登记表和成品基线。发布后按 `-VerifySwf` 所指的实际产物检查。

## 发布与复核

每个改动过的工程分别用同名 XFL、SWF 调用 `scripts/compile_test.ps1`，检查本轮 Compiler 0/0、产物刷新和派生结果。公共件过期会在发布前报错。底座另查步态，六库发布后检查已登记声音，带 `catalog` 的子库和底座还会更新技能目录。保留媒体源和对应 `bin/*.dat`，避免复制时把原音时间戳更新到缓存之后。若有意调整声音，可先输出 `python -B -m tools.things0.sounds --inventory --report tmp/next-sounds.json`，审核编码、采样数和内容变化后再调整 [声音基线](sounds.json)。

多库同时改动时，先发布新增脚本帧的技能或战技库，再发布其他依赖技能目录的库。若遇到跨库派生暂时不同步，先核实各工程的 CS6 回执，再按依赖次序重跑完整检查。修改装扮类还要用 `scripts/publish-asloader-modules.ps1` 重建逻辑包，切换时须先结束本次使用的独立投影器。

已挂载子库中的普通动作只发所属库。新增或改变库入口时再维护 `flashswf/arts/things-new.fla` 的导入声明和第 4 帧实例，发布 `things-new.swf` 并核对导入表。主片继续使用原入口。项目内的预览舞台、派生程序供体和早期未注册元件有各自用途，不能只按导出闭包清理。

~~~powershell
python -B -m unittest tools.things0.test_modules
python -B -m tools.things0.check
python -B -m tools.things0.remap
python -B tools/cfn-107/build-persistent-assets.py --check
python -B -m tools.skill_catalog --check
powershell -NoProfile -File scripts/run-things0-tests.ps1 -Stage live -TimeoutSeconds 1200
~~~

- `remap` 仅检查这组 XFL 的资产映射。归属确实变化时用 `--write`，核对差异再复跑。技能目录、近战时钟、摇滚女皇、血剑、跟地、CFN-107 和健身房各有独立验证。健身房使用固定形状 ID，底座重编后按 `tools/gym_shape_pins.py` 核身份和放置，再核对生成包。
- 原生回归覆盖五库、图标与余波，`live` 还检查静音、暂停、打断、收招、旧声音修复，以及真实装扮的快速切换、回绕和数字帧跳转。另以真实换弹驱动和声音槽复核五种入口、三档换弹负担、重入、静音与上膛策略。声音检查在原生桥接前收集请求，无法代替听感验收。
- 原生回归从主片使用的两个锚点进入，有意避开直引子库。若有拆分前的 `things-new.swf`，可以加 `-OldParent` 做缺库对照。`tools.things0.compare` 和 `tools.things0.motion` 使用独立投影器及两套隔离输入。`--before` 与 `--review-placements` 只用于纯分库阶段，不能借此放行主动更改的主角时间轴。
- 每日包审计单独要求底座、聚合入口、五个分库及登记的外置音效。它从实际主片检查两处导入、子库锚点与导出归属，再追踪依赖文件。其他美术包各自的历史导出名另行审核。
- `split` 和 `mount` 用于从旧单库向空白暂存目录复演迁移。日常修改从现役分库入手。回退分库应同时恢复源工程、发布产物、聚合 FLA/SWF、映射、生成器、测试宿主和派生资源，复查导出归属与缺件路径。

原生验证还检查同名同深度撤换。保留 F25 提前中断对照，区分自然经过 F26 时已经送达的请求和同轮强制跳到 F26 后撤换时的晚到请求。刀剑乱舞 F1 允许新实例发一次相同的声音。换弹另在驱动推进到上膛槽后切换暂停，检查恢复后未补播且弹药只提交一次。

## 恒等滤镜的单独核对

只处理已用同版播放器逐帧验证的公开动作。身体匿名挂点必须保留有效模糊，只从两项滤镜中去掉精确恒等的颜色矩阵。排除武器、装备、具名实例、单一滤镜、零半径、补间、脚本、颜色变换、缓存开关、混合模式及遮罩。武器曾依靠恒等滤镜避免矢量黑边，参见[血剑复盘](../../docs/Flash矢量黑边-姿态滤镜差异排查复盘-2026-09-08.md)。

先保存调整前、已发布的动作库 SWF 和对应 XFL 树，按仓库相对路径放在 `$BeforeRoot`。不要把音效、换装或其他源码修改混入这次对照。按实际修改的库重复传入 `--library`，在 CS6 发布后执行只读检查。

~~~powershell
python -B -m tools.things0.filters --before $BeforeRoot --expanded --library weapon --library unarmed --library skills --library arts
~~~

默认的 SWF 检查保持首批约束，只接受位于强模糊之前的矩阵，至少一个半径达到 10。`--expanded` 支持在有效模糊任一侧移除恒等矩阵，必须同时核对 XFL、注册表、元件范围和实际改变的导出。两种模式都比较剩余摆放字节和标签顺序，忽略顶层 XMP 元数据。`sourcePlacements` 是 XFL 变化数，`removed` 是成品矩阵减少数，二者受时间轴编码影响，可能不同。

这一检查无法判定显示结果。另做原生逐帧、实际换装、镜像和染色对照，留意透明边缘。swf2es CPU 路径可能出现预乘颜色舍入差异，需要对照透明度和背景合成结果。文件减少量无法直接换算为实战帧率。
