# CFN-107 鼠标瞄准输入边界

## 长枪试用补充

默认仍是七字段请求和十三字段响应。装备被动的隔离试用角色用独立 owner 请求 `L1`，仅在这个请求下才有第十四个响应字段。0 表示没有左键，1 表示持续按住，2 表示两次取样之间的短按。短按只供一帧的起射、准备姿态和投影共用。旧格式无法授予左键射击。

只有通过现有世界指针准入、实际投递成功的左键按下才可建立手势。移动须沿用该手势。松开、HUD、失焦、指针或几何轮换、切换角色、换弹与换武器撤销旧状态。主角用长枪站立或原本允许射击的行走状态，牛仔可使用自己的蹲姿。鼠标输入不会把 J 写入全局键位或角色动作 A。

被动只绑定装备、槽位、持枪实例和场景，主动另外绑定真实 buff 和准星。按 J 时保持原武器操作，启用主动目镜时空闲指针让出瞄准，左键只控制自己正在发射的手动枪线。手动目标靠近指针时按原敌方缓存选取，落在空地时沿用射手 Z。旧版关于只读悬停和显式开关的限制仅适用于原协议。

## 原 Pro 协议记录

基线：`68bc44be588dd42e735ce3a078ad14bdcc0d2a24`，工作单 `CFN-107-PRO-R0R6`。本页记录候选实现和证据边界，不能代替 Windows Host、CS6/FP20 原生验收。

## 采用路径

复用 `SessionInputAuthority.Pointer` 的世界指针准入、`WorldCompositionSurface` 的 HUD 命中/窗口归属/指针桥，以及 `ServerManager` 的现役 I1 会话和键盘门。新增的 `WorldAim` 只是已获准世界 hover 的只读投影，不创建 pointer ticket，不修改 admitted keys，也不生成鼠标点击开火。

默认目镜继续自动选敌、键盘开火。只有显式开启实验鼠标瞄准并由目镜当前会话主动取样，才发送 `WorldAimRequest`。无请求的旧客户端不会收到不认识的 I1 命令；不支持该命令的旧 Host 拒绝/忽略请求，调用者超时回退自动模式。

没有新增窗口、独立鼠标钩子、全局输入监听器或第二个输入权威。Host 的新 partial 已登记到 `launcher/contracts/window-topology.v1.json`，其声明点增长由[独立拓扑 ADR](POINTER_TOPOLOGY_ADR.md)限定在同一会话权威。AS2 入口位于已有 Shared 模块的 `ServerManager`，只读取现有 world 身份戳，不从 Shared 反向 import Logic 场景类。

## 消费接口

```actionscript
// owner 必须是本次手动目镜会话创建的普通 Object，不能使用 MovieClip 引用。
var owner:Object = {};
var point:Object = {};
// 每活动帧/每发都可调用，point 复用；内部限制发送频率与在途数。
if (ServerManager.instance.sampleWorldAim(owner, _root.gameworld, point)) {
    // point.x / point.y 是当前 gameworld 的局部坐标。
    // point.pointerEpoch / geometryVersion / sequence 是证据身份。
}
// 换装、旧会话卸载、暂停/技能退出等生命周期边界：
ServerManager.instance.revokeWorldAim(owner);
```

调用者必须先通过现役 `StageReturnFlow.worldIdentity(world)` 建立普通对象身份戳，并绑定真实目镜 buff、准星实例和当前姿态代次。桥自身拒绝非当前 `gameworld`、缺身份戳、暂停、未获 I1 输入门、进行中的 authored drag/cancel/fault，以及退役会话。旧 owner 的撤销不会清掉继任 owner 的样本。

每次读取先把 `out.valid` 设为 false，只有返回 true 的当次 x/y 可用。失效时不得沿用上一次 out。Host 投影为 stage 坐标，AS2 每次读取都通过 **当前** `world.globalToLocal` 换算；不缓存旧镜头的世界坐标，不裸读 `_xmouse` / `_ymouse`。

## 协议和身份

| 方向 | 固定字段 |
| --- | --- |
| AS2 → Host，7 字段 | `I1|WorldAimRequest|session|connection|gameEpoch|request|scope` |
| Host → AS2，13 字段 | `I1|WorldAim|session|connection|gameEpoch|request|scope|sequence|pointerEpoch|geometry|valid|x256|y256` |

整数沿用现役有界十进制语法，不接受浮点、负数、前导零或溢出。`request`、`scope`、`sequence`、`pointerEpoch`、`geometry` 均为正整数。有效点满足 `0 <= x256 < 1024*256`、`0 <= y256 < 576*256`；无效回执固定 `valid=0,x256=0,y256=0`。stage 采用现役 compositor 的居中 showAll 1024×576 口径，拒绝黑边和越界点。

会话/连接/键盘 epoch 由现役 I1 层核对；scope 把 AS2 owner/world 生命周期变成线上的普通身份。Host 要求 request 严格递增、scope 不倒退；新 scope 必须重新观察一次准入 hover，不能直接继承旧静止点。AS2 要求 sequence 严格递增，pointerEpoch/geometry 不倒退。正回执只能结算当前唯一 pending request；无效回执可撤销上一份已接受样本，包括下一次 poll 已在途的情况。

## 撤销和热路径边界

- 每 ServerManager 最多一个在途 request，每 system frame 最多发送一次。out、当前 scope cache 和调用者 point 均复用；请求字符串仅在实际发请求时生成。
- 正样本最多使用 3 个 system frame，年龄从 **发请求帧** 起算，不能用晚到回执重置成新鲜。pending 超过 6 帧后撤销，15 帧后才重试；发送失败也进入同一退避。
- Host 只保留一个待发回执槽，后来的回执覆盖旧槽。原有 Bind/Cancel/WorldPointerCancel/Cancelled 控制消息仍先于它。
- Host 的原始 hover 最多有效 250 ms。仅最近 250 ms 内仍有请求时，借用现有 compositor tick 重新检查静止鼠标；AS2 停止消费后最多保留这段刷新余量，不新增定时器。
- 样本只来自无按键拖拽的 hover，且现役 `DispatchWorldPointer` 和 native Post 已准入。Post 和样本发布在同一个 authority lock 内，避免在两者之间把旧点重新标成新 pointerEpoch/geometry。`Posted` 只证明已入 native 消息队列，不等于 Flash 已消费。
- HUD 命中、离开窗口、不可用 source/handle/bounds、Post 失败、geometry 变化、指针撤销都会清 Host 点和未发正回执。未发的正回执会被同 request 的无效回执替换；重复 invalidate 不会擦掉待发撤销。
- 静止刷新走同一个 `RouteCapturedPointer` 入口，不能绕过外部 HWND capture；派发旧排队 hover 时仍核对当前 `_inside` 路由归属，HUD 已接管后不能复活旧样本。
- AS2 在暂停、输入快照关闭、世界指针取消、owner/world/epoch 变化时清本地 cache。跨进程撤销的可见性以现役消息传递为界；3 帧龄和 250 ms 上界是未收到新消息时的独立兜底，不能把它描述为零延迟撤销。

本适配器不拥有移动转身、技能时长、攻击目标、装扮引用、换弹或动画控制权。调用者仍必须拒绝无效姿态 basis、特殊演出和换弹，再决定用有效鼠标点、现役自动目镜或现役键盘姿态。

## 已完成云端证据

所有命令从仓库根目录运行，无需连接开发机。

| 命令 | 本轮结果 | 证据等级 |
| --- | --- | --- |
| `node tools/cfn-107/test-world-aim.js --negative-controls` | 14/14；4/4 负控被对应 oracle 拒绝 | 提取实际 ServerManager 方法体、擦除类型后执行；非 AVM1 |
| `node tools/test-battle-door-input.js` | 13/13 | 现役输入门源码提取回归 |
| `node tools/legacy-mouse-retirement/tests_as2.js` | 73/73 | 现役鼠标退役源码提取回归 |
| `node tools/input-authority-review/world-drag-resume-transcript.cjs` | PASS；28 次 start / stop 配对、5 次 close | T0 源码 transcript；包含真实 revoke 方法 |
| `node tools/validate-window-topology.js` | PASS；149 source sites / 28 classified groups | 静态窗口拓扑 |
| `node --test tools/test-window-topology.js` | 8/8 | 拓扑验证器负例 |
| `git diff --check` | PASS | 文本补丁卫生 |

新增 `launcher/tests/Guardian/WorldAimInputTests.cs` 覆盖实际 Host authority 的默认关闭、scope 新采样、geometry/HUD 撤销、控制优先级、连接/epoch/request 单调性、单槽覆盖和固定点映射。Linux 源验证没有运行这些 C# 测试；提交后，既有 GitHub 隔离 Windows CI 的 canonical-all 实际运行并通过本类 12 个 case。全量结果为 9,917 通过、1 项已有 NPC policy 失败、47 跳过，详见 [CI_EVIDENCE.json](CI_EVIDENCE.json)。它是 C# authority/映射测试证据，仍不等于 FP20/真实游戏鼠标 E2E、焦点切换或实际 DPI 人验。

新增 `org.flashNight.neur.Server.WorldAimInputTest.run()` 是聚焦的原生 AS2 端口：用隔离 receiver 调用生产 ServerManager 方法，使用真实 MovieClip matrix，恢复测试前的 root world/暂停状态；不建立 socket、不触碰存档、不驱动真实角色。期望日志为 `[CFN107Pointer] SUMMARY ... failed=0`。它依然只证明端口/AVM1 语义，不能代替真 Host 鼠标链路。

## 原生验收矩阵与低注意力交接

仅在另行授权的原生验收环境执行，遵守仓库测试串行约束。先运行聚焦 Host 集，再运行仓库规定全套：

```powershell
powershell -File launcher/tests/run_tests.ps1 -Filter 'FullyQualifiedName~WorldAimInputTests|FullyQualifiedName~WorldPointerBridgeBoundaryTests|FullyQualifiedName~R3ConsumerCutoverTests'
```

再由候选 focused TestLoader 调用 `WorldAimInputTest.run()`，以及主报告登记的姿态/目镜测试。保留 Host/AS2 日志、候选 SHA、SWF hash 和实验开关状态，失败时只需附出首个失败编号及最近一组身份字段。

| 编号 | 操作 | 必须观察到 |
| --- | --- | --- |
| P01 | 默认启动、自动目镜、键盘射击 | 没有 `WorldAimRequest`；输入与自动模式保持现役路径 |
| P02 | 显式开启鼠标目镜，移动/静止鼠标，平移/缩放镜头 | 首次 scope 不继承旧点；世界点随当前镜头换算；一时最多一 request |
| P03 | 指针进入 Host HUD、其他覆盖窗口、黑边、窗口外 | 最近样本被撤销；不沿用旧瞄准；键盘门遵循现役 authority |
| P04 | Alt-Tab、暂停、文本/面板接管后返回 | 旧回执不能恢复会话；恢复必须是新 owner/scope/准入采样 |
| P05 | 改 source/输出尺寸、DPI、捕获恢复、窗口重建 | geometry 或 pointerEpoch 改变；旧正回执不复活；映射无黑边偏移 |
| P06 | 切场景、同名 gameworld 替换、旧目镜迟到卸载、换装 | 普通身份戳生效；旧 owner 不可撤销继任者；旧响应不可应用 |
| P07 | 抑制回执、乱序/重复/延迟、断线、旧 Host | 3 帧样本龄、6 帧超时/15 帧退避；自动回退；不制造输入故障或点击开火 |
| P08 | 鼠标按住拖 UI、双按钮、点击世界 | 样本暂停或失效；现役 drag/close 回执正常；没有新增射击意图 |
| P09 | 显式关闭实验开关、目镜结束、姿态 basis 失效、换弹 | pointer owner 撤销；无效姿态不承接手动弹道；后续键盘射击仍由现役门决定 |

任何 P01–P09 失败均阻断鼠标试点资格；可保留云端源码候选，不能据此合并 main 或发布 SWF/Host。视觉命中、真实 native queue 时序及 Host/AS2 协同仍由这张矩阵补证。
