# CFN-107 鼠标瞄准输入边界

## 09 全存档操作

主角和牛仔的长枪、单持一、单持二、双枪均启用对应姿态。手动瞄准需要战术目镜被动已启用、等级大于零、技能放在任一快捷栏，并在「其他 → 设置 → 键位 → 鼠标操作」允许鼠标射击。鼠标隐藏后交还键盘。撤下技能后仍可用键盘操作。主动目镜的索敌距离和原有火力范围保持独立，视觉关节限位不截断弹道。手动跟枪时只借准星附近目标的纵深，空处按地面点计算。

默认左键对应主攻击，右键对应副攻击。双枪分手，长枪保留下挂入口。单持的副攻击只把按下沿交给原搓招表，不直接射出第二发。角色、武器或输入会话切换后不可沿用上一帧的按键。下文 08 及更早的专用验收档说明仅供追溯。

## 08 换弹期间

只有当前容器的共用换弹控制器可以在枪口暂不可用时采样已经获准的鼠标按键。该采样不提供弹道。保留按住的按键掩码，只有松开后再次按下或另一只手的新按压才能请求开火打断。单持右键由原有搓招表判定。覆盖层拦截、会话失效、非当前角色、暂停、武器替换和不可移动射击状态均不得借此取得射击权。结束或打断后使用当帧重算的枪口与原射击准入。

## 四枪态试用补充

### 设置和角色分工

「设置 → 键位」页顶部是本机共用的鼠标操作，下面是当前存档的键盘映射。通过现有 `settings.host_set` 写入 `UserPrefs`，保存成功后更新当前输入会话并撤销旧手势。键位仍由存档控制。面板用已保存的 A 键和 B 键标注主副攻击。旧启动器未提供全部三项时隐藏这一组。

| 本机偏好 | 可选值 | 默认 |
| --- | --- | --- |
| 鼠标射击 `mouseFireMode` | `off` 关闭鼠标瞄准和开火，`left` 仅左键，`both` 左右键 | `both` |
| 自动转向 `mouseTurnMode` | `off` 关闭，`fire` 射击时，`aim` 瞄准时 | `aim` |
| 交换主副攻击 `mouseSwap` | 布尔值，只在 `both` 生效 | `false` |

主角和牛仔测试关通过同一套 LR1 输入读取鼠标。动作由当前持枪实例决定。临时牛仔沿用本机偏好，仍要检查自己的技能和临时存档归属。

| 枪态 | 主攻击（默认左键 / J） | 副攻击（默认右键 / K） |
| --- | --- | --- |
| 长枪 | 长枪主射击 | 交给 LongGunSubWeaponCore，按下挂配置消费和装填。无下挂时不发弹。 |
| 双枪 | 主手射击 | 副手射击。两边允许同时开火和分别松开。 |
| 手枪、手枪2 | 当前枪射击 | 主角将按下沿交给原有手枪搓招表，按本人的已学技能和武器限制判定。 |

单持由持枪行走状态机先尝试搓招。真实 B 键仍使用原消费序号。有效鼠标副攻击只提供一次按下沿。跑动或无移动射击时只允许检查搓招，不授权普通开火。切枪、技能接管或撤销时释放输入。双枪按实际枪口分别求解，在同一次采样中使用相同的手动瞄点。未准备好的枪口不能结算手动射击。主动目镜的原有锁敌和纵深计算保留。

### 隐藏光标与收枪

- 两个原生光标实现共用各自原有的 3000 毫秒静止门槛和 500 毫秒检查。进入休眠时，输入会话撤销当前世界坐标和待发的有效回复。定时采样不会解除休眠。继续接收 LR1 请求，以便第一次同点按下也能提交给原来的按钮通道。
- 已接纳的左右键只要仍有一键按住，或还有短按待取，就暂缓隐藏。真实位移或已接纳的按钮按下可恢复瞄准。鼠标移到界面、失焦、换场景或修改偏好仍按原有规则撤销。
- 手枪搓招记录最近一次明确撤销的回复序号。休眠时错过松开，唤醒后的新按下仍有一次 B 沿。仅丢一帧采样不会重复触发。没有新增协议字段，也不改键盘消费序号。
- 站姿按游戏帧计时。第 44 帧（长枪第 45 帧）允许开始放低。悬停只延后收枪，射击等实际操作重置计时。静止光标休眠时若已站稳便立即开始，从实际枪口方向出发，平射和下瞄用 14 帧，仰角超过约 26° 时用 18 帧。然后进入 64 帧连续呼吸循环。
- 待机中移动鼠标用 10 帧抬回当前枪线。收举中反向取最新姿态，按剩余距离调整时长。动作按游戏帧推进，暂停及同帧重复采样不叠加时间。任何射击准备立即中断过渡并从实枪口读取发射点。移动、换弹、单持搓招与主动目镜保留原有接管权，原目标、范围、射击与 Z 轴规则不变。

### 指针协议与撤销

| 请求尾部 | 请求 / 响应字段数 | 在原 13 字段后追加 |
| --- | --- | --- |
| 无 | 7 / 13 | 无，仅读取悬停 |
| `L1` | 8 / 14 | 旧左键状态 |
| `LR1` | 8 / 16 | 主攻击、副攻击、转向模式 |

`ServerManager` 管理会话、请求和超时，`WorldAimWire` 负责解析回包及读取世界坐标。主副攻击各取 0 松开、1 按住、2 短按。转向模式依次用 0、1、2 表示关闭、射击时和瞄准时。无效回执的三个附加字段均为零。短按仅在首个消费帧供姿态准备、起射和投影共用。不同协议的包长度不能混用。

每键须有自己获准且投递成功的世界按下事件。双键可同时按住，单独松开一键不终止另一键。仅在双键模式下，战斗右键从按下到松开向 Flash 转发为移动，并从其余报文中移除右键标志。HUD 和原生操作保留既有分发。移动不能重建旧按压。HUD、失焦、指针或几何轮换、切换角色、换弹与换武器撤销旧状态。鼠标不写键盘位图或动作 A、B。

转身以原始指针相对人物的世界 X 为准。中线左右 8 个单位内保留原方向，刚越线的手动目标暂投到竖直方向。转身发生在变换到 man 局部坐标之前。移动射击时允许倒退，悬停不启动射击或阻止强制奔跑。主动目镜只在手动开火时让出瞄准，空闲指针不改锁敌。主副射击分别复核按压、当前持枪实例和真实枪口。

### 松键与超时

在 LR1 下，成功投递的普通松键只结束对应按压，下次轮询返回松开。不能发同号撤销去覆盖已经采样、尚未被 Flash 消费的按下。两次轮询间的短按仍只用一帧。离开世界、HUD 占用、失焦、几何变化和身份失效继续立即撤销，包括已排队的按下。正回包在第 4 帧失效，LR1 当帧改发新请求，迟到的旧请求继续拒收。实际发送失败仍保留退避。

### 手动射击的纵深

- 只在出膛投影时从原有阵营缓存获取活敌人。用画面上的受击框和 16 个世界单位的余量选取最近目标。没有可用碰撞框时用身体中心周围 32 个单位。重叠时先比较框距，再比较中心距，最后比较实例名。不以旧目标加权，也不修改攻击目标。
- 仅将所选目标的 Z 写进本发弹道。坐标 X 和 Y 始终取玩家准星，仍受转身防抖和有效枪口限制。空地用指向的地面 Y 作为 Z，远端地界以上保留射手纵深的仰射，近端越界时按场景边界限制纵深。
- 极陡俯射时，如果枪口已经低于角色脚下的地面，本发子弹的起始 Z 取枪口 Y 加 1，避免出膛即撞地。枪口的显示位置和角色坐标不变。发射完成后恢复共用弹药模板。
- 手动射击记录本发的飞行时间和深度变化，水平射击也能跨纵深。直射弹到准星后保持该纵深。空地落点在两帧间时按实际地面交点收束，交给既有落地检测。榴弹保留重力轨迹和垂直初速。地图障碍、射程、其他单位、弹种和真实受击框仍可影响结果。
- 自动目镜、键盘开火、特殊导弹和射线的原有判定不在本次深度改动范围。以下原始协议仅作为历史记录。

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
