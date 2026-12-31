# CF6 两条路线的实机入口与隔离验收

每次运行命令时，`--route historical` 使用 `cf7_agent_cf6_sting_<10位随机标识>`，`--route type61` 使用 `cf7_agent_cf6_type61_<10位随机标识>`。同一轮运行中，关闭并重启候选进程仍使用本轮的目标槽。独立的预检命令不会预留下次运行的槽名，请以本次报告中的 `preflight.targetSlot` 为准。路线枚举及目标槽只读 [route-config.js](route-config.js)。默认建议来源为已存在的 `cf7_agent_scene_ready_1014`；只允许其他明确的 `cf7_agent_*` 来源，不接收真实玩家槽、任意目标槽或 fresh 初始化。目标槽必须为空。校验来源 JSON 中的存档身份，去掉源绑定和已结清的书中清理指针，只将业务快照写入隔离槽。来源 JSON 与对应旧 SOL 前后摘要必须一致。

工具只在 `saves/<目标槽>.json` 创建一次无绑定种子。Host 在 `saves/slots-v1/<目标槽>.json` 分配新身份，后续观察只读取有绑定的主档。检查 `.legacy-originals` 中的原件与清单，按 `.history` 的摘要链核对入场、结算和退出。原件清单记录 `fpJson`、`esJson`、`fpSol`、`esSol`、`handoff`，本轮克隆只允许第一项有值。主档缺失时保留证据，禁止把种子当作已提交的进度。

检查点脚本 `checkpoint-journey.js` 仍以显式 `tag` 固定本轮测试槽，每轮请使用新的标识。返程后只接受本轮新增、与母档结算及子档身份一致的退役文件。已有文件、其他存档历史、旧运行时副本和 SOL 保持原样。

61 路线在以下预检和 `run-candidate.js` 命令中加 `--route type61`。两条路线均在实际 WebView 的「冒险」页点击对应的重制卡片。等待位置、文字和可点击状态稳定后，验证可信点击、选中状态和路线。继续核对游玩目标 `cf6-sting` 或 `cf6-sting.type61`、原档凭据、书中档和战绩。书架运行脚本、封面、地图面板和检查点工具一并进入来源核对。

Host `agent_control openBookshelf` 只接收 exact slot/attempt，通过固定 `openBookshelfForAgent` 到 AS2 生产 `BookshelfPanelService.openPanel()`。它不接收书号、token、存档正文或业务 commit。AS2 入口补丁保留于 `bookshelf-opener.as.patch`；本轮已应用，不能重复应用。改 AS2 后必须由主控真实编译，再钉住新的 asLoader 摘要。

先在仓库根运行离线安全夹具：

```powershell
node tools/cf6-live-e2e/self-test.js
node tools/cf6-live-e2e/source-closure-test.js
node tools/cf6-live-e2e/manual-observation-test.js
```

候选准备沿现役 `automation/dev.ps1 -BuildOnly`，用 `automation/dev.ps1 -Status` 核对当前候选；源码或配置变化后不能复用旧身份结论。以下三个摘要必须对应主控已验证的同一轮候选和 Flash 编译产物。命令中的占位符不能原样执行。

```powershell
node tools/cf6-live-e2e/preflight.js `
  --candidate-root '<候选绝对路径>' `
  --seed-slot cf7_agent_scene_ready_1014 `
  --expected-build-identity '<64位摘要>' `
  --expected-payload-closure '<64位摘要>' `
  --expected-asloader-sha256 '<本轮scripts/asLoader.swf的64位摘要>'
```

该命令不启动游戏、不复制槽、不写存档。它检查无已有运行实例、候选完整身份、编译产物、已安装历史章节、来源资格、目标原始状态，以及没有未解决的克隆锁／恢复记录。

源码闭包使用 `source-closure.v2`：除生产逻辑与生成器输入，还收录已安装章节的背景、stage/mechanism 中的 `url`、`Background`、`assetUrl` 本地 SWF 引用、`Cf6MapMechanism` 的 A21 绑定、环境与技能配置，以及 shops/items/equipment_mods/enemy_properties 的目录和全部目录成员。每个 SWF 的实际 ImportAssets 继续递归解析；路径必须归属于仓库，不能有远程 URL、歧义、大小写别名、缺失文件或畸形 SWF。资源变更与逻辑变更都改变闭包摘要；预检不以“未安装”跳过任何资源。

炮塔还绑定原始 SWF、raw-tag 清单、位图/声音来源摘要，以及真实 `CF6_A01_Turret` XFL 目录中的描述文件、库和 native cache；未完成原生导入或发布时会拒绝进入试玩。漫画绑定 Host/AS2/Web 消费者、运行 manifest、完整性 audit、生成内容、原始素材和生成脚本；逐项核对摘要/体积、清单总数及内容实际引用，漏列图片或音频不会被静默跳过。临时 FFDec 帧导出和工具自测目录不属于运行消费者，不因递归扫工具目录而进入闭包。

CS6 原生创建的 `CF6_A01_Turret/MobileSettings.xml` 可以为空，但仍按普通文件读取并记录字节数与摘要；
该例外只适用于这一明确的附属文件，必要源文件、媒体与其他空文件继续拒绝。运行期间该文件变化同样使闭包校验失败。

本轮通行与摆件还绑定 TraversalRules/Service、PropDepthService、ActorMaskPresentation、PauseManager/DepthManager、scene-assembly 和比例/提取配方；生产 Cf6 scene 类的直接引用按有界集合继续追踪，覆盖后续出生遮罩消费者而不递归扫描整个源码仓。按实际章节 SWF 选择 traversal/auxiliary/interactive 清单资产，逐项校验声明输入 SHA 与原生输出 SHA/bytes，并沿 DOM Include、bitmap href/bin 检查漏项；未消费的辅助资产及 A07/vehicle 准备内容不展开。depth-props 清单完整绑定独立源闭包，比例 baseline pin、实际背景父XML和排除成员共同核验，缺失消费者或背景仍重复绘制均拒绝。清单自引用、重复 JSON key、路径逃逸/大小写别名、伪造摘要/体积不作为可恢复缺省值。

辅助与交互资产的真实纹理母版分别只准入 `CF6_AuxiliaryTextureSeed`、`CF6_InteractiveTextureSeed`，不可跨用：清单须精确绑定 seed XFL 路径，DOMDocument 和其引用的每个 bin cache 必须入输入摘要，额外只接纳 `SymDepend.cache`；不扩大为任意 preparation 目录。交互资产限定1736/1838/1976桶与1939培养舱，名称、源角色ID、16/25帧及原作SWF摘要一并核验；真实伤害与地图元件初始化的相关权威源也纳入身份。

运输资产单独限定 `CF6_Transport1868`、29帧及第29帧派发，唯一纹理母版为 `CF6_TransportTextureSeed`，片段仅接受 `transport-art` 对应资源；原作SWF、输入、原生文档、纹理与缓存逐项绑定。它不扩大为A07驾驶资源。人体比例的七个原生站姿XML、比例政策及实际使用的Andy对白表情WebP同样进入来源闭包。

场景 Wings 只有在章节实际引用 `preparation/CF6_ScenicWings.swf` 时才展开 `scenic-wings-manifest.json`。
该清单必须匹配受治理原作 SWF 的摘要、1777源角色、15帧及唯一 XFL/SWF 地址；输入集合严格等于生成器、比例政策、
A06/A08原几何、现役Wings单位根与发布入口，加站姿原生符号的有界递归依赖。输出SHA/bytes和DOM Include闭包共同核对，
独立XFL目录不接受漏列或多余文件、跨preparation声明、新脚本/linkage/位图；仅在运行类中出现验证用URL字面量不算实际消费。
因此未消费的Wings或旧vehicle准备包不会借这一规则扩张清单，原有门、交互物件、运输车等准入仍各自限定。

A07 只由当前章节引用的三个精确URL触发车辆闭包：`flashswf/arts/new/CF6Vehicle.swf`、`CF6_A07_BG.swf` 与 `CF6_A07_sky.swf`。
`cf6-vehicle-art.v1` 绑定原作显示节点与动作摘录、受治理R2/R5重绘、纹理清单、真实`texture-seed/texture-seed.xfl`及其DOM引用的每个LIBRARY/bin文件；
纹理绝对路径只接受当前仓库根，或由本工作树Git共同目录验证出的主检出根，且必须对应同名、按摘要命名的`source/textures`文件。后者仅解释原始制作路径；实际纹理始终从当前工作树读取并校验SHA/bytes，不读取清单指定的外部路径。这两个精确根随本轮闭包记录，其他目录仍拒绝。提取器、转换器、字体、模板、章节生成器及六个固定运行类
（Service/ActorAdapter/Combat/Timeline/Data/Rules）都入身份，不能依赖裸类名恰好被正则发现。
横向滚屏 `HorizontalScroller.as` 与 Host `MapTaskCatalog.cs` 显式纳入来源身份。原作1805第2帧仅为ActionEnd(00)，其摘要为e3b0c442…b855的空反编译稿是唯一允许为空的车辆脚本；必须同时匹配该原路径，其他空脚本仍拒绝。
`runtime-manifest.json` 另封闭绑定 prepare_runtime、原作节点、四个生产模板与 canonical Rules 模板，输出必须恰好为六个运行类且摘要、字节一致。
三套原生XFL按实际消费选择，逐项核对输入/输出摘要、大小、Include与媒体闭包及精确文件集合，RSL公开符号集合与原生符号数另验。
车辆表现根另精确包含原作 356 子弹、115 火花与391爆炸（public 名分别 CF6VehicleBullet/Spark/Explosion）。
`audio-manifest.json` 绑定原作、音频提取器和既有资产目录，输出只允许6个 CF6Vehicle 文件，并精确绑定11个既有 CF6 音频；
音效cue映射封闭，MP3摘要/长度和PCM的RIFF格式、实际样本数、样本摘要另验。原始PCM声明长度偏差按实际样本记录，不能补造静音或据此声称听感验收。
旧错误位置 `flashswf/arts/CF6Vehicle.swf` 存在于磁盘不会自动入闭包，任何实际章节或导入引用该位置均拒绝；唯一车辆RSL位置为 `flashswf/arts/new/CF6Vehicle.swf`。
这条准入不会接受任意preparation或旧vehicle准备包：旧包仅明确的bitmap1806/1808原输入经重绘清单接入，其余仍不展开。
最终车资源清单尚未生成或实际SWF缺失时会拒绝；离线fixture通过不代替真实资源生成、CS6编译或驾驶验证。

装备构建的 `CharacterBuildService`、目标HUD的 `FocusTargetHudService` / `PlayerHudService` 与直接Host目标条消费者
明确列入生产源码身份；这是候选源/产物变更检测，不将源码领先状态当作现役DLL已经部署。

章内难度配置 `difficulty.source.json` 与 `difficulty_plan.py` 同时进入章节装配输入和本闭包；物资候选源、实际章节、商店与奖励消费者共同绑定。刷怪配置变化会使旧旅程身份失效，静态预算不代替实际难度验收。

教程启用 `r7-bold` 时，额外绑定所选 SVG、原始 ZIP、转换器、原生纹理缓存、生成清单与当前 XFL 的完整引用。路径仅允许教程自己的原稿、生成目录和精确纹理导入配方；遗漏实际 Include、修改源或缓存、改选边线及扩张到其他目录均拒绝。原生遮罩裁切与游戏倍率仍由实际消费者验证，清单不替代像素或通行证据。

闭包只证明本次输入身份和运行期间是否变化。源码准备、真实 CS6 编译、候选运行和完整玩法验收仍分别记录；离线夹具通过不能证明炮塔或漫画已在游戏中执行。

固定158启用时，61路线额外绑定特种兵、Wings与老头三套原生清单、发布SWF和有界输入/输出；特种兵要求精确的 325 个输入路径及集合摘要，其他两套各最多 256 项输入。每套最多 800 个原生符号及 4 个工程文件。61 路线最多 12288 项资源，史实路线除已核准的 Roadster 清单外仍限 8192 项。特种兵清单中明确声明的共享AS2输入按生成器既有LF规则比较，运行闭包仍记录磁盘原始字节；任何内容或换行变化仍会使本次运行身份变化。三套CS6生成的空MobileSettings.xml仅按精确路径与空摘要准入。七个人形站姿来源记录经2026-11-05原生像素探针重新绑定，全部尺寸目标、容差及运行比例公式保持不变。

61候选同时绑定asLoader生成器、工程描述及`asLoaderManifest`中最多128个受控源/生成帧。定义分组、输入或实际SWF改变会使来源身份变化；来源清单不替代本轮CS6发布及真实启动。

只验证生产书架 opener、真实 WebView 和关闭路径：

```powershell
node tools/cf6-live-e2e/run-candidate.js `
  --candidate-root '<候选绝对路径>' `
  --seed-slot cf7_agent_scene_ready_1014 `
  --expected-build-identity '<64位摘要>' `
  --expected-payload-closure '<64位摘要>' `
  --expected-asloader-sha256 '<64位摘要>' `
  --execute-isolated-candidate --observe-only
```

下列入口验证返回后主动结束本局并结算。验证保留本局、继续回溯和最终结算时使用下方检查点流程。

```powershell
node tools/cf6-live-e2e/run-candidate.js `
  --candidate-root '<候选绝对路径>' `
  --seed-slot cf7_agent_scene_ready_1014 `
  --expected-build-identity '<64位摘要>' `
  --expected-payload-closure '<64位摘要>' `
  --expected-asloader-sha256 '<64位摘要>' `
  --execute-isolated-candidate --allow-clone-book-writes `
  --await-return-seconds 14400
```

runner 通过受认证的现役 legacy HTTP 生命周期入口启动候选，`fresh:false`、`rememberSlot:false`，只发送固定进档／书架打开与正常退出请求。书架的选书、选第六章和进入由实际 WebView 的可见、命中测试通过的按钮加 CDP Input 完成。被动观察器记录生产 Bridge/Host 回执，并核对实际加载的 Web 脚本摘要；它不制造业务响应。

战斗、死亡、撤退或通关由正常游戏输入触发。`run-candidate.js` 观察游戏自动发出的唯一一次返回请求。CF6 回到原角色时仍保留本局，玩家可以继续回溯。启用 `--allow-clone-book-writes` 的正常旅程会结束这次测试局。脚本核实原角色、子档终态和新书架快照的待结算局次后，在同一面板选择对应路线，通过可见的「结束并结算」按钮打开弹窗并确认一次。此时请保持书架打开，不要手动点击。

返回和结算分别记录在 `returnReceipt`、`settlementReceipt`。脚本核对提交或其配对查询的 `applied` 回执、母档版本前进、`lastRun`、唯一战绩、零 SP、资产和子档退役收据。完成这些核对后，即使截图或观察器卸载失败，仍可继续受控退出、新 PID 读回和其他存档保护检查。此前超时或缺失证明时保留现场，禁止重发入书、返回或确认结算。报告只证明实际到达的终态。离线测试使用 `node --test tools/cf6-live-e2e/return-flow-test.js` 和 `node tools/cf6-live-e2e/verified-return-observation-test.js`。

## 双路线检查点专项

在相同的工作树先通过上面的候选预检。每次只运行一个候选。使用通过资格检查的专用测试档，要求剧情 21 已完成且没有进行中的书中局。下例的 `$leaf` 是 `tmp/runtime-candidates/v2` 下已核验的候选目录名。每次换用新的 1 至 8 位小写字母数字标识。两条路线使用独立测试槽。

```powershell
$leaf = Split-Path -Leaf $candidateRoot
node tools/cf6-live-e2e/checkpoint-journey.js historical $leaf h01 A06 $seedSlot retreat
node tools/cf6-live-e2e/checkpoint-journey.js type61 $leaf t01 A06 $seedSlot retreat
```

- 脚本用内置 `书中调试` 固定种子 1110，由书架发起本局。看到 `A06 ready for normal door` 后，在 360 秒内推进对白、清完波次、走出口。经授权的快速回归可仅在测试局使用 `god`、`killall` 和 `#tp` 接近已开放的门，正常按方向键通过。辅助命令及使用范围应另行记录。
- 看到 `waiting for player to open map` 后，在 180 秒内结束过场并打开地图。脚本仅点击已启用的「撤退并返回」，核对同一局的一次自动返回、原槽和暂存结果，随后关书架和候选。不要手动点击撤退或结算。
- 两次重启均从书架选择 A07。每次点击前读取当前子档身份，点击后等待同一 `saveId` 的新版本，核对本次书架操作对应的提交、`ext.bookRun.reloaded`、局次、路线和母档。第二次不得沿用上次回溯标记。每轮核验母档历史并保存本轮版本和摘要，保留最初角色供最终比较。另核验角色就绪、入场 HP/MP、背包、装备、钱、士兵掉落和检查点原始字节。第三次重启后脚本确认结束本局，检查读档战绩只记一次、零 SP、原角色资产、临时文件回收和其他存档未改。结果见 `tmp/workbench-live-e2e/cf6/*-checkpoint-*/checkpoint-journey.json`。
- 仅测已发布的检查点时可用 `A07` 起步，省略 `retreat` 则直接关窗。此时不覆盖对应的过图或撤退。调试局不覆盖正常全章、非零冷却或奖励回流。

## 正常键鼠操作与只读观察

当前 Flash agent runtime 没有声明原生输入或像素观察能力；`agent_control` 没有按键按下／释放接口。CDP Input 仅用于已经绑定身份的 WebView 可见按钮，不能据此声称可驱动嵌入的 Flash 战斗。实际游戏操作交给已有 Windows Computer Use 或真人正常键鼠，不新增 SendInput、PostMessage、控制台脚本或游戏状态注入。

1. 仅对 runner 已启动且 `report.json` 中 PID、候选路径和摘要对应的窗口操作。入书前后核对本轮克隆槽和附属槽登记；不要另开一个启动器。
2. 输入前从当前截图确认窗口位于前台、游戏画面可见，且没有暂停、对话、商店或其他面板遮挡。键位以当前游戏设置为准，不把默认键位当作已验证事实。
3. 使用短的按下／释放配对操作；每批操作后截图确认角色、地图、血量与面板变化。长按必须由支持明确释放的现有输入工具执行，并在结束或异常分支释放全部由本批按下的键。没有这种接口时只使用工具支持的完整单次按键操作。
4. 失焦、暂停、窗口消失、身份改变或结果不确定时先释放本批按键并停止后续输入，再重新观察。不要把状态接口的 `readyForRuntimeAutomation` 当作前台、未暂停或战斗就绪证明。
5. 死亡、撤退或通关后让游戏自动返回。正常测试旅程由脚本确认结算与读回，检查点专项则先保留本局并回溯。若证据不完整，请保留现场，不要再次进入、重发返回或修改存档。

若任务另行授权使用既有 `书中调试(seed, startMap)` 做短实机验证，必须单独记录调试起点与辅助命令，不能把该结果写成正常全章通关。非零起点会截短关卡列表，`StageManager.currentStage` 因而从0重新计数；背景配置按 `currentBookMapId()` 返回的实际关卡身份匹配，仍核对来源URL、当前世界和存档身份，不再用截短后的序号索引整章地图。专项入口 `scripts/run-cf6-map-presentation-tests.ps1` 联合验证实际MovieClip缩放、像素边界、调试起点与地图生命周期；真实关卡画面仍需另外观察。

`manual-observation.js` 供已有 runner 会话按需调用，不自行启动、退出、读取凭据、轮询或发送输入：

```javascript
const observation = await require('./manual-observation').snapshot({runtime, admission});
writer.append({kind:'cf6_manual_observation', observation});
```

这里的 `runtime` 和 `admission` 必须来自本轮 runner 已完成的候选启动与附属槽登记，不从旧报告拼装新权限。调用在现役认证会话上读取一次 `agent_control status`，前后核对候选身份、PID、端口、加载 attempt 与槽位；输出只保留有限状态。前台、暂停、地图、血量和持键状态均明确标记 `unknown`，必须由正常画面观察补充。该辅助模块未接入 runner 自动循环，使用它不产生战斗完成或物理输入证明。

初始书中存档必须匹配所选路线的角色、等级、累计经验、初始金币／SP、装备强化和固定技能清单。史实仍为60级/+11；61为35级/+1，并逐一核对12个快捷技能槽。返回要求原克隆角色资产不变、精确局次零奖励、所选路线记录成立，并由新 PID 正常加载克隆槽读回。截图、哈希链观察记录和报告位于 `tmp/workbench-live-e2e/cf6/<run>/`。

每轮将入书前、实际入书保存屏障、书中初始角色、返回和重启读回的测试槽 JSON 原字节分别保存，并在报告绑定文件名与 SHA；不会只保留入口摘要后丢失可复查正文。克隆准备、其他既有槽的摘要基线和失败后的摘要集合另存 `save-protection-*.json`。这些证据文件只记录测试现场，不写回存档、不触发业务重放，也不把失败改为通过。

只有实际生产页面请求及配对 Host 回执、原槽的 active 记录、两份存档绑定和书中档的 origin/seed/bookId/routeId 全部一致，且该槽在新旧目录均无既有主档、历史、退役凭据、检查点或旧 SOL，才登记本轮唯一的 `bookrun_<24位hex>` 附属槽。其他既有槽必须逐字节不变，不能产生新的 SOL。

结算后检查 `saves/slots-v1/<runId>.tombstone`。旧目录中即使出现同名文件也不能证明本次退役。核对 Host 退役回执的校验和、路线、结果、临时角色的 saveId、修订与摘要，以及原角色对应的结算修订。原角色已有后续写入时，比对历史中的准确版本。临时档在最后一次观测后又前进时，须另有本进程 Host 确认记录。临时 JSON 和检查点目录均应已清理。脚本不会代替 Host 清理。`checkpoint-journey.js` 也使用相同的检查。

失败不会重发入书／返回，不自动删存档、删锁、还原或重新克隆。工具只尝试正常关闭 exact 候选，保留测试槽、所有附属产物、`report.json`、克隆锁和恢复记录。下次预检会拒绝未处理的状态。

恢复前先确认原 runner 和所有游戏进程已退出，保存失败产物，并核对 `CloneSaveGuard.inspectCloneLock({root,slot})` 与恢复记录的 exact 摘要。离线恢复使用现役 `restoreAbandonedCloneFromRecovery({root,appData,slot,expectedLockSha256,expectedRecoveryRecordSha256,expectedRecoveryStatus,assertNoRuntime})`，`assertNoRuntime` 必须调用现役 `GenericOpener.assertNoLauncherBeforeMutation`。该方法只能恢复目标克隆槽到记录中的 `targetBefore` 并验证来源未变；它不处理书架未知写，也不清理附属书中槽。未知业务结果先沿原操作对账，不能靠还原克隆重新发奖；失败证据及附属槽另行保留，不用旧备份覆盖来源。
