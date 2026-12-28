# 枪械战斗演出与分组试玩

运动件仅在玩家常驻持枪时按当前装扮代次绑定。注册过的背枪和腰挂使用静态插件层。M4A1、M4A1 狱火、AK47、Glock 18、P90、M249 和 Mossberg500 为已试玩通过的七个外观。另按 batch32.json 的四批分件接入 24 款长枪和 8 款手枪槽武器。再按 series.json 接入 347 款，另有 19 款圣骸从黑爪同模继承，图谱共覆盖 405 款。旧姿态和非玩家 AI 仍走原有表现。运行时分件不覆写原生美术。构筑预览有独立的静态挂件与持姿实现。

按症状找例子和当前约束，见[枪械演出索引](../../agentsDoc/art-direction/README.md)。只改参数时直接看[装备作者入口](#装备作者入口)与下节。

## 调参和重载

从仓库根执行。纯数据调参无需重编译 AS2，生成后重新启动游戏。固化的验收清单会校验表的 SHA-256，调参后用新清单重新验收。

~~~powershell
python -B -X utf8 tools/gun-performance/build-gun-data.py
python -B -X utf8 tools/gun-performance/build-gun-data.py --check
node tools/gun-performance/test-visual-store.cjs
node tools/gun-performance/test-visual-equivalence.cjs
~~~

| 修改目的 | 编辑源与适用范围 |
|---|---|
| 切件、支点、行程 | pilot-paths.json、batch32.json、series.json。图谱来自[标注与增量](../gun-atlas/README.md#权威输入与派生文件)，勿手改 atlas.v1.json。用原生装扮 ID 查找。沿用各文件的原图像素坐标、标记和缩放，生成器转为装扮空间。 |
| 持枪、后坐 | tuning.json 的 families.members 指定归属。travel、climb、decay 和 arc 可在 weapons 下按装扮 ID 覆盖。fit 的 rest、lift、trigger、grip 是装扮局部单位，roll 以度计。首个曲线样点应为 0。独立原画姿态使用 authored 组。 |
| 机柄和末弹 | mechanics.json 的 cycleMode 控制击发时的外露机件，lock 指定锁定部件，emptyAction 控制空仓操作，openBolt 约定不后锁且空仓重装上膛。 |
| 挂点和弹壳 | mod-sockets.json 编辑挂件偏移和父层。case-overrides.json 对缺省弹壳做弹种、弹药名称和装扮身份校验。原 XML 映射优先。 |
| 音效 | reload-audio.json 选择原有上膛音频子片帧。rack 和 dualRack 的 0 表示保留原声点。射击、换弹许可、装填提交和跳帧仍由原逻辑负责。 |
| 动态纹理 | texture-clocks.json 仅列原图依赖已核完的装扮。新增未知子片、脚本或美术分支时先移出名单，运行 test-texture-clocks.py 复核。 |

例如单独调 AK47 的显示后坐行程，在 tuning.json 的 weapons 内找到「枪-长枪-AK47」，保留原有 legacy 等字段，在同一对象添加 travel 数值。标准族行程可从 families.rifle.travel 查看。用同一枪、同一站姿和同样的射击节奏对照，勿改弹种或射速作为补偿。

运行文件为 data/weapon-animations/gun-performance.txt，UTF-8 无 BOM，LF 结尾。首行用制表符分隔 CF7GUN1、记录数和副武器规则，兼容早期只有前两列的表头。之后每行六列，依次为装扮 ID、L/S、主体、挂点、弹壳、表现参数。缺省字段用减号，静默壳用叹号。旧四个生成入口转发到同一个全表生成器。构建前按字节比对，写入通过同目录临时文件替换完成。

启动的 S9 阶段单独等待枪表。读取最多等 5 秒，结构失败、缺表或超时后冷启动保留原生装扮，迟到请求不能替换在场实例。启动只建索引，首装按记录解码。离线生成器检查数值、装扮集合和具体 JSON 语义。运行时的结构检查不代替构建校验。当前未提供战斗中热更新入口。原版共用人物骨架、声音子片、原生时间轴与特殊控制器按既有编译流程维护。

迁移复核可用 test-visual-equivalence.cjs --baseline --table <外置等价版路径>，需要本地有 3fcaa83b480 的历史。该对照只适用于修正前的等价表。修正后的当前表用默认校验以及各专项测试。

## 圣骸同模涂装

19 款枪使用 coating-variants.json 校验指定黑爪来源、注册点、轮廓和新版素材摘要。枪族参数、挂点、弹壳、分件继承自源枪，各装扮拥有独立的记录、缓存与位图。预设 S1 至 S4 覆盖新枪、双持与刀具。原编号 001–394 保持不变，395–413 为新枪。大剑和匕首随预设配置，不占枪号。

~~~powershell
node tools/gun-performance/test-coating-variants.cjs
~~~

## 数据与画面

1. 先按 [枪械图谱](../gun-atlas/README.md) 维护原始标注和修订。图谱提供几何位置。装备是否生效仍由 ModRegistry 和现役装备系统决定。
2. 使用同一外观首帧 PNG 的像素坐标在 pilot-paths.json、batch32.json 和 series.json 描述移动轮廓。pilot-sources.json 固定美术摘要和注册点。换图应重审轮廓。生成器统一变换到装扮空间并检查方向，写入下方的统一数据表。运行时不加载这些 PNG。
3. GunPartRig 只为匹配的装扮创建同级图层，从本机正在显示的原生影片剪辑取得两倍纹理。运动时用反向轮廓在原画开孔，以同一纹理填充活动件并露出补画的内构。静止时摘除遮罩并隐藏活动件画稿。插件可固定在枪身、弹匣或顶盖。动态余弹和弹链在动作开始时重新采样。装扮更换按持有者身份清理。
   如果武器脚本单独改变装扮自身的局部矩阵，在同一处调用 `GunPartRig.syncSkinTransform(skin)`，让同级分件、遮罩和静态挂件跟随。只变动父容器时各层已共同继承变换。参见双态 870 的 `pose` 和 `scripts/run-dual-870-tests.ps1`。
4. GunMechanismPose 按原版换弹位置采样每只手的位移、转动和抓放。击发位移只跟随持枪系统的真实提交。单持沿用副手触碰轨。双 Glock 交替以枪柄下压腰侧备匣，闲手警戒。双持中的前置盒匣、P90、Mossberg500 先把非装填枪暂挂于侧面，再腾出手操作。手动下挂换弹不播放主弹匣动作。原版弹药、提交帧、射速、射线与打断仍由现役驱动决定。
5. ShellSystem 按持枪实例将抛壳窗和可见端面投射到游戏空间。Mossberg500 以三游戏帧延迟跟随泵动，P90 下抛使用 AS2 弹壳池。常规枪口按下文进行可逆校准，保留弹种与无壳策略。光束继续走原有照明控制器。

## R2 运动与落地

- 连发全程保持握把抓点，限制伸直临界点的肘角变化。Mossberg500 单持使用预持姿态，泵把和前手共同运动。M249 按实际射击回执叠加 16 帧缓释曲线。准备发射时区分校准端面与当前原生标记，实际发射与姿态回写的关系见[全图谱演出](#全图谱演出)。
- 每个换弹段拥有一个释放凭据。只在完整姿态提交后触发，一手一段最多一次，轨迹采样、同帧重复、切皮重绑不重复丢匣。提前换弹同样直接丢匣，不更改弹药经济。P90 的旧弹匣窗按本次余量绘制，弹链箱有独立落地速度和低回弹，管仓无弹匣。手动下挂沿用原分支。
- GunMagazineDrop 冻结旧弹匣和附加件的独立位图，按原缩放、倾角和左右朝向在当前地图运动。出生后不依赖武器引用，冻结当时角色 Z 作为地面。落地且装填已提交、允许贴图时用 add2map4 全矩阵写入当前 deadbody 第 2 层并回收。换图清理，暂停不推进。最多 8 个活动物、每个 96 × 96 区域 8 笔、每地图 256 笔。视觉效果关闭、不可用的地图图层或超预算按装饰处理，不阻塞换弹。

以战斗倍率为基准。手位按二维投影做接触，轮廓在绑定后由现有原图采样。手部细分、近景放大、极端角度、切换时复位和高负荷掉帧仍需人工复核。

## 首批扩展与双持节奏

batch32.json 固定四批各八个装扮、原图 SHA、注册点、活动轮廓、匣口、拉柄、底部挂点、底板半宽和试玩插件。先在实际首帧图上分清固定机匣与活动部件。图谱的 topSeat 有时位于枪内，演出配置用外露接缝作为移动原点，保留图谱原文和装备逻辑。首批配置与后续批次由 build-gun-data.py 合并进同一运行表。GunAtlasPilot 按记录类型解码，或交给 GunSeries 处理。生成后核对原生像素与实机两部分证据。

带独立抛壳窗的款式开火时只移动窗内机件，拉柄留给装填。随动机件按每把枪的有效行程运动。五把带固定前握把的武器沿用自己的支撑点。扩容件作为弹匣的子件一起脱落。试配用于验证可见部件，未穷举全部改装组合。

双持引用首帧上身基准，进出仍走 GunPoseTransition。每手沿真实换弹段推进。握把供弹的武器单手斜收、下压腰夹并提回警戒，另一只手保持朝前。前置弹匣和顶置、管仓武器临时挂低另一把枪，由腾出的手跟随装填。提前换弹避免多做一遍拉柄动作。混合双持沿用异枪的原有补弹规则，若两手均有余弹，须等第一手完成后再次请求换弹。

## 全图谱演出

- 以原生装扮 ID 为分件单位。trial.cjs 维护 329 款基础外观和 76 款涂装，试用列表还收录 trial-aliases.json 的 8 条同外观异物品。装备实际槽位取 slotUse，部分装扮名中的“长枪”和实际槽位不同。
- build-series.py 依据 series.json 的轮廓、锚点、各部件行程、活动帧与注册点生成由 GunSeries 按需解码的紧凑行。四种冲突来源按游戏实际装备包与注册边界绑定。多帧长光束外遮罩取可见范围并集，纹理仍只申请切件所需的局部区域。原生射击、原生枪口、仅换弹时显示分件由三个独立字段控制。进入变形或技能专用帧后，分件和手臂动作一并让出控制。
- 活动玩家首次绑定时比对原点、外观和装扮代次。满足校准条件时，枪口标记跟随可见端面。枪口件按自身局部轴投射末端。回收时只复原同一装扮代次的同一个标记。nativeBore 款由原生脚本或时间轴负责，避免再画一截延长口。原始标记仅用于身份检查和恢复。两类都保留射速、散布、弹药提交和弹道逻辑，校准款的弹体出生位置随端面改变。
- GunSeriesAction 负责逐发、弹鼓、转轮、折开、杠杆、发射筒和能源件。GunSupplyArt 处理特定供弹结构。只在实际抽匣阶段呈现匣唇和被遮住的匣身。逐发跳转、共享尾段、双鼓别名以及拒绝帧单独测试。带原生弹体的发射筒沿用自身画面。
- 实机检查按发射时刻记录枪口世界投影、传入生成位置、生成后的弹体和枪火。诊断仅在隔离工具运行时开启。采样为 0 不代表无误差，尤其是专属开火路径。逐帧手腕、受控投影与实机之间的单位和条件不同，应分别报告。

## P0–P2 精修

- 空仓、余弹、逐发和混合供弹分别读取原有的装填许可。XM25 和 TTI Gen 12 要等实际门帧选择分支，插值位置不能批准掉匣。提前换弹正常落匣，余弹仍在膛时省略多余的拉柄。取消后未提交的弹匣做淡出回收，库存回调确认装填后才允许写入背景。实体接触与永久贴图各记一次。
- GunRecoilState.handling 按结构选择握持与后坐曲线。M249、Mossberg500 和 Glock 18 沿用独立姿态。牛仔单手枪沿用原画双臂。实际发射提前取样时，以当前出口为轴保持原有方向，提交或撤销后恢复显示。普通枪、设备口、动态枪口及不经统一发射器的武器分别校验。
- GunModLayer 与 GunModSockets 负责静态挂件和随动部件。背挂进入持枪态时让出静态层，切回后再建，匿名旧影片没有稳定注册点的保持原样。静态层不接管枪口。mod-sockets.json 由全表生成器合并，build-mod-sockets.py 为兼容入口。test-mod-contact.cjs 检查装配资格及接触，传入 --equipment 和已导出的 manifest.json 可覆盖重名来源。
- GunCasePolicy 消费运行表中的玩家弹壳例外。吉他以当前形态和实际弹种分流。转轮和折管枪在开膛时从当前供弹口倒壳。empties 是请求数，spawned 是进入 AS2 池的数量，受视觉上限影响。GPU 或 AS2 最终可见像素另验。
- GunPartRig 在换皮、卸载、换图时按身份释放位图。地图级记录只保留像素资源及回收索引。GunReplayProbe 在专用自动回放槽记录关节位移和发射后的挂点投影。只在认证绑定且存档匹配时独占方向、动作与奔跑的八位输入掩码，武器变形等快捷键另有采样路径。正常试玩槽不启用回放。
- 试玩预设 R 至 R5 覆盖外置版的机构、空仓、手位、转管和重炮。X 包含八款重点枪械，Y 和 Z 为双 MP40、双 P90。M1 至 M10 用于验证活动件、切枪收纳和同名双持不同装配。加前缀 ! 进行裸装对照。不改变正式角色档案。

## 增补验证

以下均从仓库根执行。几何测试需要项目所用的 FFDec。原生扩展测试在宿主可用时独占 CS6，用测试清单记录未采样外观，切勿将未采样解释为通过。

~~~powershell
python -B -X utf8 tools/gun-performance/test-gun-geometry.py
node tools/gun-performance/test-mod-contact.cjs
node tools/gun-performance/test-art-leases.cjs
python -B -X utf8 tools/gun-performance/test-texture-clocks.py
node tools/gun-performance/test-reload-cues.cjs
node tools/gun-performance/test-ik-reuse.cjs
node tools/gun-performance/test-mechanics.cjs
node tools/gun-performance/test-supply-contact.cjs
node tools/gun-performance/test-shoulder-carry.cjs
python -B -X utf8 tools/gun-performance/test-shoulder-carry.py
node tools/gun-performance/test-replay-input.cjs
node tools/gun-performance/test-kinematic-motion.cjs
node tools/gun-performance/test-recoil-motion.cjs
node tools/gun-performance/test-shell-policy.cjs
node tools/gun-performance/test-held-port.cjs
node tools/gun-performance/test-hybrid-gate.cjs
node tools/gun-performance/test-gun-supplies.cjs
powershell.exe -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-gun-part-pixels.ps1 -Extended -TimeoutSeconds 960
~~~

## 生成与验证

从仓库根按需执行。build_pilot.py、build-series.py、build-mod-sockets.py 和 build-case-policy.py 都转发至同一个全表构建，无需重复执行。原生像素、动作测试和三个加载包分别验收。

```powershell
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py --check
python -X utf8 -B tools/gun-atlas/test_atlas_integrity.py
python -X utf8 -B tools/gun-performance/build-gun-data.py --check
python -X utf8 -B tools/gun-performance/build-pixel-probes.py --series
node tools/gun-performance/test-series-motion.cjs
node tools/gun-performance/test-series-projection.cjs
node tools/gun-performance/test-series-transitions.cjs
node tools/gun-performance/test-series-kits.cjs
node tools/gun-performance/test-motion.js
node tools/gun-performance/test-wave-motion.cjs
node tools/gun-performance/test-paired-motion.cjs --json
node tools/gun-performance/test-fire-r2.cjs
node tools/gun-performance/test-drop-r2.cjs
node tools/gun-performance/test-mods.cjs
node tools/cfn-107/persistent-tests.js
node tools/cfn-107/reload-tests.js
node tools/cfn-107/test-tactical-fire.js
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-gun-part-pixels.ps1 -Series
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -TimeoutSeconds 900 -QuitFlashAfterPublish
```

原生测试使用真实共享资源，验证六个基础外观的 14 个移动轮廓、原位开孔、移位图色、复原、动态子件和换装释放，还检查 7 次实际掉匣贴地、管仓拒绝及跨世界清理，再运行原姿态、指针与持续持枪夹具。32 款新增武器另用三包原始资源检查 82 处轮廓和 6 次掉匣。狱火来自另一资源包，在隔离游戏里单独验证。前后证据分别保留。-Series 增加五个资源包里的可稳定采样项，自动列出不属于这些资源包、动态帧或没有安全像素的排除项。测试失败的像素不会被自动略过。

## 试玩与回归

按 automation/README.md 选择匹配的本地开发候选。关闭其他游戏实例。只选已有 99 级、能进房间的 cf7_agent_ 测试模板，测试只写全新随机隔离槽。不要把真实角色作为种子。需要时按 tools/cf7-agent/README.md 仅在当前进程解析 DOTNET_ROOT 和 DOTNET_ROOT_X64。

```powershell
node tools/gun-performance/journey.cjs . <测试模板名> 1 2 3 4 5
node tools/gun-performance/journey.cjs . <测试模板名> 6 7 8 9 10 11 12 13
```

原 1–5 组为 M4A1 与 Glock 18、AK47 与 P90、M249 与 Mossberg500、M4A1 狱火与双 Glock 18、无附件 M4A1 与 P90 / Mossberg500 混合双持。每组均从装备状态开始，切换枪态、真实击发、换弹、检测独立掉匣、一次贴地、分手腰插、复位并保存退出。自动化结果在 tmp/workbench-live-e2e/gun-performance 下，成功后仅释放本轮自动化克隆。失败记录和未确认退出的槽位须保留。

扩展测试 6–13 分别对应试玩菜单 1–8。每组从第一款长枪开始，通过装备界面依次切换第二和第三款，再实际使用双持。试玩组号 9 和 0 分别为原 4、5 组。分组与器材取自 kit.cjs 的 racks。每组第二级选项 1–3 为三款长枪加双持，4–6 为同样长枪加单持。其余同组长枪保留在背包里。

open-pilot.cjs 是同配装的人验入口。需要绑定明文候选清单、组号及本机测试模板。它使用启动器已经支持的 normal 交互测试槽，每次启动新建隔离档，保留已经试玩过的测试角色。不提供自动签收或正式发布。


### 全图谱验收

先跑 test-series-kits.cjs 验证编号、槽位和所需弹药。series-trials.json 为 73 个隔离测试组，包含首轮三把长枪与双 P99 改的左右朝向。仅在当前开发候选已核对、游戏关闭且有可用测试模板时运行。可将数组的子集保存到本地临时文件进行单组补测。

```powershell
node tools/gun-performance/journey.cjs . <测试模板名> --series tools/gun-performance/series-trials.json --continue
```

同机串行调用。--continue 在一组失败后保留记录，每组独立检查进程和存档保护。通过记录要求相同候选、资源摘要、保存退出、影子确认、其他存档完整及克隆清理。退路与 Killer 7 的模板没有独立货币弹药堆，检查真实击发、换弹拒绝和零落匣，不能计入成功装填。

play-series.cjs 接受绑定候选的 cf7.series-play.v1 本地清单，--check 只预检。交互时 0 是枪口复查，字母可选主题，三位数字选择一款，用加号组合一把长枪和最多两把手枪。组号或编号前加 ! 可去掉样例插件，如 !0。清单绑定当前检出、测试模板、运行包和美术库。成功打开欢迎页只表示具备试玩条件，正式验收与发布另行确认。

## R3 与 P3

### 装备作者入口

在武器 `item` 下与 `name` 同级写 `<gunMotion ref="ar_straight_mag" travel="6.4"/>`。可参考 M4A1、AK47、M249、P99 改、M202 和勃朗宁 725。省略此节点时沿用机构默认方案。装备提示框第三侧签取当前装扮的有效中文名，表未就绪或无对应装扮时不补猜测文字。

* `data/equipment/gun_motions.xml` 中 Profile 定义 ref、允许的机构 kinds、最多 8 字的 label 与可选默认值。Skin 为单个装扮指定独立方案。每个装扮只允许一个有效方案，同一装扮的装备别名不能作相互矛盾的配置。独立 Skin 优先。同源涂装随基础装备，圣骸沿用对应黑爪。
* 在投影前叠加演出参数。travel 为后坐行程 0 至 64，climb 为抬升角 −20 至 20 度，decay 为累积衰减系数 0 至 1，rest 与 lift 分别为前后、上下基准偏移，范围 ±256、±192。位置按装扮局部单位，双枪还会受持姿上限约束。专用原画轨道禁止覆盖通用数值。
* 改标签或数值后运行下方构建，重启游戏生效。枪械分件、轴心、运动轨迹、肩托接点仍由 series、tuning 和既有专用美术源维护。跨机构换动作需制作对应分件。XML 不能替换弹道、伤害、装填时长或整套美术。
* `subweapon-cases.json` 按副武器身份、弹种与储备绑定。即时抛壳按实际发射事务计数，留膛型在换弹成功后一次退壳，未成功则保留。无壳类型不套用主枪抛壳规则。第三列表头承载副武器规则，新读取器仍可读旧双列表头。
* 枪盾、完整卡宾套件及六种高级下挂与现有配件共用 GunAtlasMods 和安装点。调整轮廓、安装点或绘制后同时重建 Web 包，保留 gun-equipment 下的两张同源图。角色构筑只接收有效配件名，左右手分别绘制。静态纸娃娃仅预览装配。

```powershell
python -B -X utf8 tools/gun-performance/build-gun-data.py
node tools/gun-performance/build-web-mods.cjs
python -B -X utf8 tools/gun-performance/test-gun-motion.py
node tools/gun-performance/test-subweapon-cases.cjs
node tools/gun-performance/test-shoulder-stock.cjs
node tools/gun-performance/test-web-mods.cjs
```

构建命令加 `--check` 可核对产物。试玩选择 V 进入双 P99 改、M202、725、M16 战术版和 M4A1 战术版的对照组。M1 复查带镜折管。M9 试 M203。M11 至 M16 依次试镇暴、喷火、微型导弹、转轮霰弹、金属风暴、铁血肩炮。M17 试长枪盾与手枪卡宾套件。按键以玩家当前映射为准。

## R4 肩扛专项

校准端面、首发方向与松键回稳见[肩扛规则](../../agentsDoc/art-direction/principles.md#axis)。离线检查从仓库根运行。

~~~powershell
node tools/gun-performance/test-shoulder-axis.cjs
python -B -X utf8 tools/gun-performance/test-web-shoulders.py
~~~

按上文的隔离试玩方式，V4 对照 M202、FLASH、RPG7V2、PF98A 与双 P99 改。V5、V6 复看同族，V7 单验原生展开。
校准款在两侧分别试平射、上下短按、松开后再发与换弹接管。记散布前首发角和当帧显示轴，另看枪火期的承重与回稳。
姿态夹具与 Web 预览各自只证明对应的执行路径，不能代替游戏内连续画面。
