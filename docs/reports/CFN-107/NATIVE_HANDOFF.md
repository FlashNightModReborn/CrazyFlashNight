# CFN-107 原生验收与低人工注意力交接

## 本机 main 试点（#476 合并后）

保留 Pro 七个提交及下方原方案。普通角色沿用现有枪态。只有共享主角模板、当前控制对象、两个精确验收槽位同时满足时，才从存档入口选择持久容器。脚本测试仍可按原方法显式授权单个单位。当前代次明确退出后不再自动重试。查询验收模式不会绑定 AgentHarness 或打开虚拟输入。

| 隔离槽位 | 行为 |
| --- | --- |
| `cf7_agent_cfn107_auto` | 持枪试点和原有战术目镜自动索敌 |
| `cf7_agent_cfn107_mouse` | 同样的持枪试点。开启战术目镜后，长枪可以采用有效世界指针。目镜结束或身份变化后撤销 |

实体键鼠须从正常的隔离开发候选窗口进入。无人值守工具用于检查状态和回执，窗口不会主动取得前台。两种模式都保留原开火键。极近点按这一发实际枪口和枪管方向判断，越过后方或几乎重合时拒绝手动投影，并保留现役键盘方向。该发不会再用同一个反向点计算自瞄。

完整 Windows 检出逐个读取数万份素材时，可给 `cloud-verify.py` 加 `--timeout-seconds 2400`，保留所有断言和前后源码一致性检查。

先用 `python -B tools/cfn-107/check-gun-assets.py --self-test` 校验当前物品表和变体、资源映射以及发布 SWF 中的具名枪口。重新编译后加 `--published` 回读四个容器的首帧调用和牛仔身体、头部基准。资源 SWF 通过 `_global` 调用已装载的逻辑类。生成器和校验器均要求保留这一边界。

- 铁枪、wa90 变形款、Six12-Matryoshka 使用专用双枪口。设备控制器决定当发端点，Six12 只在成功发射后切换。
- MACSIII 当前参数只调用 1–16 帧。改动循环或过渡参数时需重新核对。
- 黑洞军工旧版追风邀月弩具有两个同名端点。仅记录这一份既有导出，新增缺失、歧义或位置层级变化均报错。推广前须解决该歧义并通过 `--strict`。
- 资源完整性在入库和发布前检查。运行期仅防御未就绪、旧引用、错代次和已有明确退出条件。装扮未就绪期间禁止用旧端点发射。没有按帧猜测永久缺件的计时器。

下文保留云端阶段的交接记录。最新范围以本节为准。人验、性能和正式发布分别记录。

Pro 云端阶段没有占用开发机、执行 CS6/FP20 或真实游戏鼠标链路。既有 GitHub workflow 已在隔离 Windows runner 完成 C# 编译/测试，12 个新增 WorldAim case 通过；Launcher 全量仍有一项冻结基线也存在的 NPC policy 失败，详见 [CI_EVIDENCE.json](CI_EVIDENCE.json)。这不授予游戏原生验收资格。候选范围、源码身份和精确产物见 [README.md](README.md)。使用仓库现役互斥锁、scratch 备份/恢复及运行时隔离政策，不绕过 busy/uncertain 状态。

## 一、接手顺序

1. 在独立检出取得候选分支，核对 Issue/PR 登记的完整 commit/tree。先运行一键云端回归，确认源码无漂移。
2. 确认只有 `cf7_agent_*` 隔离槽位和测试场景参与；保留真实玩家存档。基线与候选使用相同装备、关卡、随机种子（如现有入口支持）、输入脚本和帧预算。没有种子控制时注明非确定性，不伪造逐帧同一轨迹。
3. 依次完成三包、things0、Cowboy 独立素材的 CS6 构建。每个目标分别核本轮 Compiler `0 errors / 0 warnings`、目标路径、刷新时间/大小/hash 和真实 SWF 导出/读取；任一项缺失即停止后续资格判断。
4. 串行运行 focused TestLoader 和命中 Host tests。异步 suite 必须等完整结束标记；只见编译通过或开始标记不能计为通过。
5. 执行下面的短回放矩阵，采集自动 probe、必要视频和截图。只有目视遮挡、换弹手感、转身及鼠标端到端环节需要真人集中查看。
6. 汇总失败编号、首个坏帧、源码身份、产物 hash 和 probe 上下文。通过全部适用门后回填 Issue；推广范围和关闭由维护者裁决。

## 二、构建及自动门

先检查现役工具参数；下面命令对应冻结源码。编译与测试必须串行。

```powershell
python flashswf/arts/new/cowboy_utils/build_long_gun_author_guides.py --check --self-test
python tools/cfn-107/build-persistent-assets.py --check
python tools/build-asloader-modules.py --check
python tools/build-asloader-modules.py --check-projects
node tools/assemble-collapsed-frame.js --check
powershell -File scripts/publish-asloader-modules.ps1 -ForceFull
powershell -File scripts/compile_test.ps1 -Target 'flashswf/arts/things0/things0.xfl' -PublishOnly -VerifySwf 'flashswf/arts/things0.swf' -TimeoutSeconds 240
powershell -File scripts/compile_test.ps1 -Target 'flashswf/arts/new/素材库-牛仔支线/素材库-牛仔支线.xfl' -PublishOnly -VerifySwf 'flashswf/arts/new/素材库-牛仔支线.swf' -TimeoutSeconds 240
powershell -File scripts/run-gun-pose-contract-tests.ps1 -TimeoutSeconds 600
powershell -File scripts/run-shoot-reload-cadence-tests.ps1
powershell -File launcher/tests/run_tests.ps1 -Filter 'FullyQualifiedName~WorldAimInputTests|FullyQualifiedName~WorldPointerBridgeBoundaryTests|FullyQualifiedName~R3ConsumerCutoverTests'
```

原生接手仍需仓库要求的 Launcher 全量串行回归：`powershell -File launcher/tests/run_tests.ps1`。本单的 GitHub 隔离 Windows 已对精确候选执行 canonical-all：9,917 通过、1 失败、47 跳过；唯一失败为已有 NPC policy 的 36/37 计数失配。本轮没有改掉该断言，不能把全量记为通过，也不以 focused 集代替。源码及原生构建变更后的开发机资格须重新登记。

`run-gun-pose-contract-tests.ps1` 复用现役 focused runner 和 Cf6ActorAppearanceNativeHost 的生成配方及 things0/things RSL。旧 tracked CF6 宿主的目镜素材已经落后于冻结源，本轮不改它；`prepare-native-host.py` 从当前真源生成到 `scripts/tmp-cfn107-gun-pose-host`，并保留输入/输出指纹。数学/recoil、真实 MovieClip 身份、指针端口及四态 native placement 各有日志标记。夹具 sentinel 初始化验证 placement/回调，不是完整真实弹药/玩法链；游戏内矩阵仍需下一节。`-SkipCompile` 只检查入口/恢复，不是 native 通过。

三包 publishing 的归属检查必须完成；不能只验证新类 child 包，漏掉旧包重复嵌入。四态新增类不从各 XFL 偷带另一套生产类真值。Cowboy loader 还须从实际游戏资源表读取到新 SWF，不能用“磁盘存在”代替运行时已加载。

现有 PR ownership CI 正确报告旧 `asLoaderShared.swf` 缺 `GunPoseMath`、`GunRecoilState`、`PlayerGunPoseProfile`、`TacticalAimController`、`PersistentGunRig`，旧 `asLoaderLogic.swf` 缺 `PersistentGunMan`。保持该门，完成真实三包构建后再跑完整 ownership、inheritance-order 与 function-size 检查；当前后两组被前项失败跳过，未获通过证据。

## 三、实验入口与保护

四态候选明确限定 `兵种 == "主角-男"`：这是当前默认 spawn 的共享运行模板，实际男女外观由 `性别` 和装扮决定，不等同于只支持男性皮肤。两种外观均需原生验收；旧 `主角-女（弃用）` 及其他独立模板未迁移。在现役隔离测试装配处设置 `unit.__persistentGunPilot = true`，再调用原 `状态改变` 进入对应站立/行走。默认不设置。`unit.__gunPoseProfile = "compact"` 必须在下一次新持久 man 创建之前设置，验证第二份数据姿态，无需改主角大时间轴。

鼠标开关通过正式类端口 `TacticalAimController.setMouseAim(unit, true/false)` 设置；只在真实目镜开启后生效。通过原技能入口授予目镜，禁止测试器把 `自瞄中=true` 或伪造 buff 当成端到端效果。无新 Host、无 I1 准入、无有效 scope 时应回退自动模式，原键开火。

这些设置放在获准的 tracked TestLoader/隔离 fixture，不给正式存档加默认开关。现役 Harness `world.act` 没有任意 eval 接口；Host passive 模式也会禁用虚拟输入。不得绕过该门来声称 Host 鼠标端到端自动通过。

## 四、短回放矩阵

| 编号 | 场景与操作 | 自动证据 | 集中人验点 |
| --- | --- | --- | --- |
| G01 | Cowboy 长枪，左右朝向，0/±30°，站/走/蹲，单发与持续射击 | 同游戏帧 advance≤1；当发实际枪口有限；token/item一致；SWF两空guide存在，原生补间可读，写身体/头后无基线漂移 | 肩锚不脱节、双手同握一枪、三档观感不回退 |
| G02 | 当前主角男女装扮四态，各方向 stand→walk→stand×10，同状态请求×30 | 同模式兼容转换 token/man不变，attach计数不增；不同模式安全换代 | 下身步态和上身互不截断、两种外观与近远侧层序 |
| G03 | 双枪错开两手输入、同帧双发，两手分别上/中/下原键输入 | 两槽item/receipt/commit分离；副手不清主手冲量；视觉角对应源profile，弹道偏移沿旧规则 | 主副手后坐独立，原作者三档角、角色体积/遮挡合理 |
| G04 | 手枪/手枪2/长枪/双枪，满匣、空匣、缺备用弹、单/双手续换、按键继承与打断 | 原装填点单次库存提交、整组射击封锁、续换和取消身份；程序姿态后逐帧对照作者 guide，缺 guide 安全退出 | 音效与弹匣/手位时序、两段换弹确有原生运动、换弹后无黏住矩阵 |
| G05 | 挂枪/背枪/刀鞘关闭→换装→重开；同名 skin/man 更换；受击/跳/跑/技能退出再返回 | canonical不被挂载抢占；旧load/unload拒绝；新ready前不发射 | 刀2/刀3实际鞘角色、放枪遮挡、首帧闪烁 |
| G06 | 真实目镜自动：平地、错Z、浮空、倒地、换目标、丢锁/死亡、续开/到期 | buff/reticle/world身份；当发枪口与投影；无共享AI目标改写 | 有限角内枪线跟随；极角回退明确，无身体反折 |
| G07 | 手动：有效角内空地、重叠目标、锁深→移出、极近/背后/超角窗 | hover稳定、同Z空地、目标Z锁定、非法点不取得投影；临时字段发射后清掉 | 指针反馈可理解，现役合法转身与移动射击限制保留 |
| G08 | Alt-Tab、暂停、Host HUD、文本框、对话、窗口/geometry变化、拖拽 | epoch/geometry/scope撤销；迟到消息无恢复；pause advance=0；原输入事务配对 | 恢复后无突然朝旧点射击，拾取/NPC/拖拽未被抢 |
| G09 | P90 免费弹、XM214 暖机、M134、QJZ171/GM6、铁枪与榴弹、XL2/XPML21/A24、D-12 | 每项对应武器原控制器/端点/回执；高射速不重复积分、不重复弹耗 | 内部机械与人体动作叠加，特殊枪线/射线/盾炮台不偏移 |
| G10 | 六种手枪搓招、死亡绽放/追猎、CF6/佣兵/战宠及其他现役共享模板 | 旧无probe路径保持；共享准星不能建立目镜手动会话 | 典型旧动作无回归；不宣称它们已迁移 |
| G11 | compact 数据姿态、四态代表枪、撤掉候选 linkage、缺件素材 | 缺件由资源检查拦下。容器或基准缺失只退出一次。换装过渡不得发射或使用旧枪口 | 新姿态无需重铺主角时间轴，回退可辨识 |

G09 是逐项兼容资格，不要求同一次长录像包含所有武器。先各取一次开火/换弹/变形的短片，再只对出现差异的武器延长验证。失败时保留现场，不机械把矩阵全部重跑一遍。

## 五、少人工注意力安排

自动阶段由本地 agent 完成 checkout、build/check、原生编译、focused suites、产物指纹、probe 日志解析和失败定位。输出一张结果表与按 G01–G11 命名的短片索引；长日志只在失败时展开。维护者集中看三组片段：双手/层序与换弹、连续目镜与跨Z、Host撤销与特殊武器。

实际鼠标 hover/拖拽、焦点转移、DPI/窗口变化不能由后台 AS2 fixture 代替。若本地已有获准的原生输入自动化，可复用其正式入口；否则由真人执行 G07/G08 的短顺序，agent 自动记录。不要为省几分钟新增独立输入注入器或要求用户反复复制粘贴控制命令。

探针只观察，不创建射击、消费弹药或改姿态。精确 include/attach、只读 `record` 与离线 `check/compare` 命令见 [NATIVE_PROBE.md](NATIVE_PROBE.md)。每轮至少记录：源码 commit/tree、全部产物 SHA-256、profile、武器与方向、隔离槽、首尾标记、单位/世界/pose普通身份、attach/rebuild、advance/sample/solve/commit、Host输入身份和活动帧。自动核验失败直接输出首个坏帧及前后记录；视频用于判断几何与观感，不替代日志。

## 六、性能与感官口径

冻结基线、候选默认、候选四态开关开启、候选手动模式分别测，不混为一组。每组先预热，再固定帧窗重复；保留硬件/分辨率/FP20版本和敌人数。报告 p50/p95/p99 帧时、峰值、每帧求解/每发采样、暂停期间活动以及 attach/rebuild。source proxy 的墙钟不叫 AVM1 性能。

代码复用 Matrix 不证明 Flash 内部 setter 零分配；单次高射速成功不证明持续 GC 稳定。没有采样数据时该格填“未测”，不能填“预计更快”。示意 SVG 只验证生产数学形状，不是实际角色首帧、CS6 图或正式美术。

## 七、产物与关闭条件

以下七种证据独立列：云端源码、CS6 fresh Compiler、目标 SWF 读回、FP20 时间轴/引用、Host 鼠标链路、性能、新旧观感。本轮已执行云端源码验证；另有独立 GitHub Windows C# 编译/测试证据，不替代其余六种游戏原生/感官证据。

回填 Issue 时注明每个 G 编号通过/失败/未执行、确切源码与产物、关闭开关后的回退状态，以及仍未迁移符号。当前男女装扮及适用的特殊模板未验收时，不写“全量四枪态迁移完成”。方向帧与旧资产只有消费者闭包和原生验证齐备才退役。

关闭 #107 需要更新后的唯一方案 P0–P4 有效范围完成、四态及角色/扩展示例验证、所需原生与人工门闭合，且没有隐含的新弹药/射速/散射/换弹规则。本轮 Draft PR 为接手候选，不自动触发 main 合并、runtime promotion、Steam 或每日包发布。
