# 世界光照捕获合成：开发入口与验证边界

当前范围：默认捕获合成、AS2 世界光照卸载与首版动态分辨率；字体外观获维护者确认，换档恢复/交接已完成本机开发构建回归。2026-09-22 已完成配套 runtime 发布，普通入口已覆盖现有角色进游戏、合成/输入桥启动、设置同步与 Esc 返回、窗口退出；实际部署身份与结果以 [发布记录](../../../docs/runtime-build-reproducibility.md#release-protocol) 和机器 manifest/consensus 为准。AS2/SWF 与 Host 必须配套使用；不要用旧 Core 验证新版 asLoader 的光照。其他机器的画质、输入与长时稳定性不能由本机结果代签。

2026-09-22 下一阶段顺序评估：保留当前成果，优先把统一显示与统一输入归属一起设计，再接入粒子并研究天空/地图拆分。增量成本、接口边界和人验节点见 [渲染 ADR §7.2](../../../docs/launcher-渲染架构-长期决策-2026-05-21.md#72-2026-09-22统一合成与输入优先的顺序评估)。这是后续提案；本原型仍有独立输出/HUD/WebView2 窗口，未实现统一焦点权威。

2026-09-25 本地天气候选：AS2 投影天气类型、强度与雨花地面带；旧质量档字段仍随快照发送，原生忽略并使用固定有界预算。AS2 天气 Drawing API 回退已移除，连接或原生能力失效时保留选择状态但不在 Flash 补画。原生 D3D 从现有逐帧 F 包接收镜头 x/y/scale，在同一输出上绘制跟随世界画面的雨雪沙尘雾、刀痕和雨花；命名氛围与直接叠加也在原生主 pass。天空盒仍由 AS2 绘制。本地 CS6 编译、隔离 GPU 预览和配对开发构建不等于真实游戏场景、弱机净收益、人类观感或正式部署通过；批次范围见 [BP8](../../../docs/战斗表现迁移-路线图与验收-2026-09-22.md#4-交付包清单)。

## 启动

原生着色器由 `native/world-compositor/ShaderBake.cpp` 在构建阶段编译并嵌入 DLL；
`ShaderSources.h`、`Ray*Shader.h` 与 `NightVisionShader.h` 是源，`CompositorShaders.g.h` 仅写入构建输出目录。
构建使用 toolchain lock 钉死的 Windows SDK `d3dcompiler_47.dll`，不会采用系统同名 DLL；
游戏启动只创建 GPU shader，不执行 HLSL 优化编译。捕获首帧与恢复仍保留原 10 秒期限和新鲜帧 fence。
窗口拓扑启动回归见 [CombatFxProbe --startup](../combat-fx/README.md)；日志的 `nativeState`、
`captureGeneration` 与 `nativeStage` 区分初始化和实际捕获，WGC 尺寸可在捕获尚未启动时已知。

### v4 输入会话开发候选

当前输入桥工作区支持有界会话与配对续接；这是未发布施工，不能继承页首既有 runtime 发布结论。
R4 配对 Host 另要求 native 的 `ProbeGetCaptureSize` 扩展（WGC 尺寸及 capture generation）；原 ABI 3 Stats 布局不变，但不能混用缺该导出的旧 DLL。非客户区状态变化只重建 WGC 会话，保留输出窗口和输入桥；`world_compositor_capture_generation` 包含初始创建/恢复/非客户区重建，不能当作输入会话续接次数。
原生夹具及边界验证见 [G1 入口](../../native/world-compositor/g1-fixture/README.md)，状态见[施工计划](../../../docs/统一合成与输入归属-分阶段施工计划-2026-09-22.md#11-续接记录当前唯一状态)。

带采集的普通上限验收入口：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File launcher/perf/flash-compositor/collect-game.ps1 -CandidatePath <repo下tmp内的配对候选目录>
node launcher/perf/flash-compositor/analyze-input-trace.cjs <launcher.log> <pointer-observed.json>
node --test launcher/perf/flash-compositor/analyze-input-trace.test.cjs
```

采集入口启用 FocusTrace，等待实际游戏退出，按精确候选路径及新鲜进程时间核对 recording-context 后才复制日志；每轮写入独立 `tmp/world-input-run-*`。本入口使用普通输入上限，小 cap 续接压力测试继续单独运行。诊断分析按 session/sequence 连接 Host 投递与端点进入/返回/拒绝，保留独立的 panel_request 列表；没有 AS2 释放目标的因果身份时不自动关联为按钮成功。

`build-game.ps1 -OutputRoot <仓库 tmp 内新目录> -NativeRoot <已构建的三模块目录>` 可保留旧候选并生成独立配对；省略参数保持原开发入口。
`run-game.ps1 -CandidatePath <该目录> -FocusTrace -InputSessionTestCap 8` 核验配对后启动、启用本进程焦点采集并加速输入续接。
`InputSessionTestCap` 默认 0（使用生产上限），非零须为 8…8388605；仅 `tmp/` 开发候选识别 `CF7_INPUT_SESSION_TEST_CAP`，正式 runtime 不采用此覆盖。
它不改 config.toml 或存档；环境值在脚本结束时恢复。小 cap 是实验刺激，不能把该模式下的次数写成默认生产频率。

### G2 内容证据补证入口

`powershell -NoProfile -ExecutionPolicy Bypass -File launcher/perf/flash-compositor/test-g2.ps1`
按已有默认 5 秒相位串行运行单适配器正例、F 冻结、全部源冻结、误捕获 P 和真实 Flash 素材；支持 `-Adapter intel|nvidia`、`-SkipBuild`。
它保留原计数门槛；旧 `test.ps1` 矩阵仍可使用。未测/没有内容变化证据不能算通过。
原生旧 ABI 3 结构保持不变，G2 开发探针额外要求配套的 `ProbeRequestContentProof` / `ProbeGetContentStats` 导出。

- `run.ps1 -Topology embeddedF -Auto -StallF`：仅冻结本轮 fixture F，S 状态栏与 P 继续刷新，再恢复 F；停推阶段必须判败，恢复阶段必须有内容与输出对应证据。
- `run.ps1 -Topology embeddedF -Auto -DebugHoldFrames`：冻结本轮 fixture F 与 S 标签更新；要求 captured=0、presented>0，识别重复呈现旧纹理。
- 两种冻结开关只允许探针自建 fixture，互斥且不能与 `-CaptureOutput` 合用；不暂停真实玩家 Flash 进程。
- covered 相位每轮最多 4 个显式内容 proof。原三像素 palette/marker oracle 保留；额外两次完整 ROI 回读计算所有 RGB 像素的 FNV-1a 摘要，逐像素核对 raw 1:1 输出，误差上限 2。
  Native 正常游戏路径不请求该诊断，不新增每帧 CPU 回读。证明的是离散样本之间的 F 内容变化与 Present 前 GPU 输出，不是 Flash 逻辑、屏幕扫描、输入延迟或性能收益。

单次运行含故意冻结时 exit 2 / success=false 是预期探针判败；套件还必须核对具体失败判据、刺激有效及恢复证据，不能只看到非零退出就宣称负控有效。
本入口仍是 ProbeForm / 素材播放器；真实 Guardian 装配与人类验收的出口见[分阶段计划](../../../docs/统一合成与输入归属-分阶段施工计划-2026-09-22.md#11-续接记录当前唯一状态)。

正式入口使用根游戏 EXE；下列脚本保留为开发/诊断入口，不作为玩家启动前置。正式 producer 从源码独立编译合成器和两个输入模块，经双故障域共识进入 runtime；不复用本节的临时二进制。

已生成配套开发构建后，从仓库根运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File launcher/perf/flash-compositor/run-game.ps1
```

正常选择角色并点击“确认”即可，游戏就绪后自动接管，没有“其他 → 测试”的合成/调色按钮。合成模式不绑定存档，所有角色均可使用。按维护者明确的本机开发测试偏好，后续直接使用现有高进度存档覆盖关卡与战斗，不再为该测试另建角色或把专用槽位作为门槛；历史记录中的“合成原型验收”仅说明此前实际使用的角色。脚本校验 Core、原生模块和 asLoader 的本地开发配对哈希；该记录不是正式 runtime identity/closure 或发布回执。

构建与启动还会执行 `fontctl generate --check`。字体源或投影过期时，先在仓库根运行 `node tools/fontctl/cli.js generate` 再重试，避免带着整套字体角色回退进入验收。

需要重建时：AS2 源码变化先走 `scripts/compile_test.ps1 -Target publish -TimeoutSeconds 240`；然后执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File launcher/perf/flash-compositor/build-game.ps1 -Run
```

要求已有 .NET SDK 10.0.300、MSVC x64、含 C++/WinRT 的 Windows SDK。脚本不安装依赖，不改正式 `runtime/`；输出为根 `tmp/flash-compositor/game`。使用 Core.exe apphost，并仅为该进程设置 `DOTNET_ROOT_X64`，保留既有热键守护链。

## 职责与协议

- `scripts/类定义/org/flashNight/arki/weather/WorldLightingBridge.as`：`world_lighting` v1 单向视觉投影。普通快照约 2 Hz，天气更新/场景事件立即发送；独立 sequence、scene 标识，不把 MovieClip 引用当跨场景身份。天气候选在同包追加可选 `weatherNative/weatherType/weatherIntensity/weatherQuality/weatherGroundMin/weatherGroundMax`；原生忽略 AS2 质量档，镜头位置/缩放从 F 包逐帧取得。AS2 不再绘制天气；未收到本连接代 `weather_caps` 时只保留天气选择，配对旧 Host 将缺少天气画面。
- `WeatherSystem` 保留游戏时间、光照判定、夜视资格、奖励倍率、单位状态及天气选择；原 `LightingEngine.applyLighting(gameworld/天空盒)` 已退出运行路径。桥只清除旧容器 ColorMatrixFilter 和 ColorTransform，每个场景/容器一次；天空渐变仍留 AS2；天气粒子及环境叠层由原生绘制，能力失效时不回退 AS2。
- 视觉光照按 AS2 已推进的游戏帧计算，绕开 0.1 视觉阈值，不修改权威 clock/light/reward 字段。当前八项参数为 RGB/alpha 乘数、亮度、对比度、饱和度、色相；不传库存、存档或装备写指令。
- `launcher/src/Tasks/WorldLightingTask.cs`：校验协议与有限数字，连接断开使已排队快照失效。
- `launcher/src/Guardian/WorldCompositor/`：采用递增快照；普通昼夜使用 350 ms 矩阵插值，模式/跳时及暂停昼夜在同场景内立即采用。转场 `Ready=false` 期间保留最后有效调色并继续捕获，不撤掉合成层、不采用过渡报文中的临时中性色；新场景 Ready 后还需等到捕获时间不早于该次 Ready 接收时间的有效帧，再按近期等待时长的平滑估计，在 80–180 ms 内适应新矩阵。首次启动直接采用正确矩阵，不从白天色淡入。不从现实时间推算游戏昼夜。
- `launcher/native/world-compositor/`：WGC → GPU 区域复制 → 单次颜色矩阵/Gamma（legacy）或 3D LUT 三线性采样（lut-set-v1，mode=="光照"）→ 主画面及氛围叠加 → 天气粒子批量绘制 → DirectComposition 输出。天气颜色复用当前矩阵或 LUT 调色路径；透明混合顺序须经真实场景判断。游戏路径以 30 FPS 为节拍目标，取最新帧；无新源帧而动态天气/氛围有效时继续呈现。面板/最小化时关闭捕获会话，恢复重建帧池并等待新帧。LUT 仅在变更时整块上传（32³ RGBA8），ClearLut 即回退矩阵路径。

输出仍是 Guardian 所有的 layered + noactivate tool window，在既有 HUD 下方。显示区保持原尺寸，Flash 子窗口可缩小；输出窗口按原生合成器的等比视口映射鼠标，键盘焦点仍归 Flash。复用 WebOverlay 已有鼠标钩子，物理移动不拦截，世界区域的按钮/滚轮由有序队列独占转交；鼠标移动按渲染节拍合并，按钮前先送最后位置，拖动期间暂缓改变源尺寸，失焦/隐藏取消未结束手势。它不代表 HUD/WebView2 已统一合成，也未证明桌面合成层数瓶颈彻底消失。

`FlashInputBroker.exe` / `FlashInputBridge.dll` 与本仓 x64 Flash projector 配对。broker 校验子窗口、所属 PID 和宿主根窗口后，只向该 Flash UI 线程安装 `WH_GETMESSAGE`，在目标进程内交付鼠标包，转换宿主物理像素与 Flash DPI 坐标，并统一该进程的鼠标状态/捕获查询。它不更改桌面鼠标位置，也不向其他应用装钩子；启动时核验所需导入，失败即停止该次渲染。退出恢复 WndProc 和导入；DLL 在目标进程内固定到进程退出，避免仍在执行的回调落入已卸载代码。跨显示器 DPI、第三方叠层与其他 Flash 二进制仍需各自运行验证，不能仅凭构建通过外推兼容性。

## 共享数字层与呈现诊断

当前世界、伤害数字、PlayerInfo 资源/底栏/Buff 和完整主 HUD 已接入共享呈现，HUD 槽保留原层序与成组回退。光标和多数 Web 面板仍有独立呈现归属，共享输出不等于绕过 DWM/MPO。实施与部署边界见[启动与统一呈现优化](../../../docs/startup-input-presentation-optimization.md)。

2026-10-10 共享主 HUD 脏区域重绘和 Native 有界像素缓冲复用已形成隔离候选；成本分解、测量入口、候选哈希与 GPU/CPU 证据边界见[专项记录](../../../docs/shared-hud-render-cost-2026-10-10.md)。现有 `CF7_PLAYER_HUD_PROFILE=1` 可记录主 HUD 绘制/提交及异步 Native GPU 区间，默认关闭。它不测 DWM、物理扫描或真实战斗 FPS。

只在已构建且完成清单核验的隔离候选上运行共享像素夹具，不启动真实游戏或注入物理输入：

```powershell
. ./launcher/resolve-dotnet.ps1
$dotnet = Resolve-Cf7Dotnet -ProjectRoot (Get-Location).Path
$env:CF7_TEST_SHARED_WORLD_CANDIDATE = Join-Path (Get-Location).Path 'tmp/runtime-candidates/v2/<candidate-leaf>'
& $dotnet test launcher/tests/Launcher.Tests.csproj --filter WorldSharedPresentationGpuTests --logger 'console;verbosity=normal'
Remove-Item Env:CF7_TEST_SHARED_WORLD_CANDIDATE
```

夹具核对模块实际路径、哈希与候选 identity/closure，检查源/输出像素、padded stride、缩小后残影、清除与无源回灌；另有旧/共享路径的静态源观测，以及亮屏条件下 UI 停泵期间原生设置提交和动态源计时环绕回检查。只有 Windows `GUID_SESSION_DISPLAY_STATUS` 明确为 On 才运行持续呈现资格；Off、Dim 或未知单独跳过，不自动亮屏、不以跳过充当通过。夹具进程显式使用 PMv2 DPI；失败日志保留，不能通过放宽颜色断言或把静止源当成持续帧源修绿。Host 测试装配与真实游戏入口分开记录，GPU 回读不代表物理 scanout 或测试员机器验收。未设置候选环境变量时全部跳过。

### 子弹视觉源帧同步与诊断

`NativeFrameTag` 在 1024×576 根逻辑坐标的 `(0,560)`、`(16,560)`、`(32,560)`、`(48,560)` 绘制四个 16×16 色块。帧末各视觉 section 已生成后、F 包发送前，只有 ordinary 处于原生所有权且 `ChainVisualBridge.flush()` 实际生成 F8 时才发布标记；任一通道缺失、身份非法、断连或没有 gameworld 时隐藏，场景退休时释放自己的 MovieClip。四块依次编码 magic `0x13579B`、24 位逻辑帧小端 RGB、16 位 F5 epoch 与校验字节、帧字节补色；校验为五个 epoch/frame 字节之和再加 167。原生先以 `min(sourceW/1024,sourceH/576)` 求实际内容尺寸和居中偏移，再映射色块中心并用 `Load` 解码。标记只在世界源图采样时清理，覆盖一源像素的光栅/滤波边缘；CAS 的邻域采样使用同一清理规则，原始捕获保留用于配帧和诊断。清理发生在原生特效、天气、灯光与 HUD 合成之前，不再改写最终画面或占用额外整帧同步纹理。

GPU 同帧门要求 ordinary 与 chain 的 epoch/frame 均已知，并分别核对源标记中的 F5 epoch＋逻辑帧和 F8 的逻辑帧。F5 每次能力配置推进自己的 epoch，F8 只在重同步／场景退休时推进自己的 epoch；两套计数不能要求相等，F8 epoch 不写入源标记，只继续承担有序接收和旧包隔离。原生保留最近 8 个不可变子弹快照，GPU 只绘制与捕获源标记精确匹配的那份；同身份更新替换旧快照，任一通道 epoch 变化或未知身份清空历史，空快照不分配子弹数组。身份不匹配、标记无效或对应快照已越过容量时，只抑制无法确认的子弹，世界与 HUD 始终呈现当前捕获画面。禁止把子弹对齐失败扩大为整帧历史回放或无限等待：该旧策略会在空子弹、持续一帧错位下冻结整个画面，同时 Flash FPS 和 Present 计数继续增长。旧 ABI 和没有完整 F5／F8 身份的画廊仍走原路径，此时 AS2 不发布标记。该策略不改伤害结算、碰撞或受击时序；极端缺包时允许短时缺失子弹视觉，不绘制身份错误的子弹，也不延迟整个世界。

`ProbeSetBulletFrameV2` 在 ABI 12 的旧记录之外追加 ordinary／chain 各自的 epoch、frame；旧 `ProbeSetBulletFrame` 保留，未知身份使用 -1。新 Host 必须配套带 V2 与 `ProbeGetBulletSyncStats` 的 native，104 字节统计分别记录最近提交和最近一次成功 Present 实际采用的候选、版本合并次数，以及提交、捕获和呈现 QPC。`world_bullet_sync` 每秒最多记录一次，FocusTrace 对应 `world.bullet_sync`。`candidateOrdinary`、`candidateChain` 与 `candidateVersions` 都是候选统计，不是 GPU 最终历史选择的源帧号；`candidateFrameIds=true` 表示候选携带身份，`sourceLogicalFrameInStats=false` 与 `presentedSourceMatchKnown=false` 保留这一观测边界。QPC 相近不能代替源帧身份，也不能据此声称物理 scanout 已验证。

`ProbeGetBulletSourceStats` 是可选的 80 字节诊断扩展。Host 仅在既有 `diagFocusTrace` 开启时请求；原生最多每秒执行一次 1×1 GPU 解码，用同一个 `ReadFrameTag` 输出 16 字节结果，经 query 和 `DO_NOT_WAIT` 异步读取，不增加逐帧或整画面 CPU 回读。`world_bullet_source`／`world.bullet_source` 记录源 epoch/frame、有效性、该次采样绑定的历史及匹配身份，区分 `tag_invalid`、`history_empty`、`history_gap`、`source_older_than_history`、`source_ahead`、`epoch_mismatch` 和 `probe_error`；`pending` 表示还没有结果。`sampleNumber`、捕获/采样 QPC 用于识别旧结果，不能把采样到的源标签和历史匹配升级为最终子弹像素、实际游戏碰撞或物理 scanout 验收。诊断失败只影响该结果，不停住世界或自动修改配帧策略。

### 内容视口、天气灯光与比例回归

捕获客户区可能包含 Flash `showAll` 黑边；客户区到最终窗口还有独立的等比缩放和黑边。世界底图使用完整捕获视口，子弹、精灵、射线、天气与夜视使用其中的居中 1024×576 内容视口。点光源/场景灯光采样和氛围世界坐标反算使用同一内容区域，内容外不受灯光或氛围污染；HUD 继续使用输出物理像素。输入仍通过现役 `WorldPointerMapper` 映回 Flash 客户区，不添加第二次内部黑边扣除。

`run-viewport-regression.ps1 -CandidateRoot <candidate> -OutputRoot <新证据目录>` 校验 candidate 完整性并记录 identity/closure；开发编译可改用互斥的 `-NativeDll <绝对DLL路径>`，此时只形成开发模块证据。入口使用锁定 SDK，创建自有源/输出窗口，不读写玩家存档。覆盖 16:9、16:10、4:3、超宽、窄高、微小尺寸舍入、低分辨率放大、独立输出黑边、非中心锚点、摄像机平移缩放、HUD 像素保持、同会话切换、快照边界/恢复与诊断分类；五类天气、动态/场景灯光和氛围另做内容内可见、黑边不变及灯光锚点断言。原有真实 Socket→FrameTask 子弹时序回归仍须运行。GPU 回读不替代真实 Flash 旅程、跨屏 DPI、HDR、其他驱动或物理输入验收。

候选完成清单核验后运行受控 GPU 回归，未设置环境变量时测试跳过而不计通过：

```powershell
. ./launcher/resolve-dotnet.ps1
$dotnet = Resolve-Cf7Dotnet -ProjectRoot (Get-Location).Path
$env:CF7_TEST_SHARED_WORLD_CANDIDATE = Join-Path (Get-Location).Path 'tmp/runtime-candidates/v2/<candidate-leaf>'
& $dotnet test launcher/tests/Launcher.Tests.csproj --filter WorldBulletPresentationGpuTests --logger 'console;verbosity=normal'
Remove-Item Env:CF7_TEST_SHARED_WORLD_CANDIDATE
```

夹具经真实回环 Socket、生产 `FrameTask` 和候选 native 覆盖五种 F5 样式与一种 F8 穿刺联弹，F8 使用与 F5 不同的 epoch，注入正反向及积压时差，从最终合成回读同时核对画面游标、native 候选身份、出生／删除／清空和版本合并；额外检查消息持续领先一帧时历史匹配仍逐帧前进，以及连续 16 个空子弹错帧样本都更新世界。源码帧先到时，断言当前世界推进且错误子弹不显示，不能再把整帧冻结当作通过。测试 Host 与 candidate Core 分别记录路径和 SHA-256。标记由受控源窗口生成；这是受控机制证据，不是 AS2 标记光栅、碰撞、健身房现场、物理 scanout、性能基准或正式入口验收。AS2 修改另须取得对应 CS6 focused 与 publish 证据，真实游戏场景单独记录。

**Focused 入口：** `scripts/run-bullet-visual-tests.ps1`（弹丸所有权和原生源帧标签）与 `scripts/run-visual-wire-q2-tests.ps1`（Q2 协商、旧包退役及 256 样式编码）。成功要求本轮 Compiler `0/0`、唯一闭合 suite 行为和 SWF 函数尺寸门，静态 `-SkipCompile` 不算编译或行为通过。

<a id="首版动态分辨率调度"></a>
## 动态分辨率与性能方案

2026-10-11 画面增强：普通游戏 CAS 默认开启，按实际 H/M/L 与捕获/输出倍率适配；短时历史反馈默认关闭。“本机与 Web”提供两个独立、可保存的开关。配对正式运行库已推广，普通入口启动与窗口关闭复验通过；具体参数、合成顺序、Worker 例外、未通过的无人值守退出检查及画质验收边界见[CAS 与短时反馈](../../../docs/世界画面-CAS与短时反馈候选-2026-10-11.md)。实战观感和弱机收益仍待推广测试。

2026-10-09 开发版性能方案：C# 是唯一策略与本机配置权威，AS2 只测量 Flash 实际帧时间、执行完整表现目标并回报；断连保持末次有效状态。AS2 自主后备、前馈 hold、旧两字段 P 指令及 Host 旧两档控制器已退役。旧存档“性能等级上限”仅保留 schema 兼容，不再约束调度，Web 不再展示该控制。维护者反馈“可行”并授权正式发布后，本批已完成 RuntimeBundleV2 promotion 与普通入口启动/关闭检查，测试员可从普通正式入口回归；身份与证明见[本轮发布记录](../../../docs/runtime-build-reproducibility.md#2026-10-09-本机性能方案与统一画面调度正式发布)。具体回归范围见[本机性能方案验收记录](../../../docs/设置-Web-Panel-人工体验验收-2026-08-21.md#2026-10-09-本机性能方案开发批)，不将反馈或入口检查扩大为全部战斗、弱机收益或跨屏 DPI 证明。

`PerformancePolicy` 持有 `通用/性能/画质`、`自动/固定` 与可选绝对绘制高度上限，存于 Host `UserPrefs`，只保留当前与上一组；相同方案重应用不覆盖撤销点，撤销后消耗上一组。固定模式采用所选预设最高允许的完整目标；它不固定一个随 AS2 preset 改义的数组序号。内部档位唯一来源为 `RenderSchedule.Stages`，首版参数为起点，不声称全硬件最优。配置界面先不开放档位编辑、任意策略或学习系统。

每个目标含 Flash 原始栅格高度、显式 LOW/MEDIUM/HIGH/BEST 画质与离散效果级。先取预设最高高度、手填上限和当前可用源尺寸的最小值，再在这个绝对预算内部按档位比例降载；小窗口仍有降低尺寸的余地，固定模式使用预算顶部。高度按当前窗口和 Flash DPI virtualization 换算物理子窗口尺寸，不上采样；窗口/全屏/DPI 变化重新计算，允许高分辨率下低于 50% 的倍率。尺寸重建保留逻辑压力档，决策跳过当前窗口下完整目标相同的邻档，不因窗口缩小/恢复绕过恢复计时升档。刘海屏显示测得的源尺寸与实际画质，并区分换档、暂停、后台、断连和过期；旧“1% low”已明确为低位 FPS 采样，不能解释成逐帧尾部帧时间。

效果级 0/1/2 对应 AS2 既有纯表现预算的 0/50/100% 降载量，并同时给原生天气 quality 0/1/2 与新弹壳上限 256/128/64。天气顶点实际消费该 quality；新弹壳额度下降时不删除既存生命周期，既存粒子自然沉降/确认，因此活跃数可暂高于新额度。光照、弹道、枪口和命中原生容量不缩减。NPC 面积系数与镜头容差归回初始化稳定默认，均不随画质切换；本方案不把它们迁成 C# 业务权威。

唯一换档器保留阈值、持续确认、严重卡顿到允许底档、慢恢复及固定失败冷却，不再另外运行连续 softU 反馈。默认阈值仍来自 `launcher/data/world-lighting/render-schedule.json`；已去掉它的 benchmark `fixedStage` 开关。暂停、转场、失焦、过期样本及捕获未就绪时不积累压力。实际目标完整生效后才启动静置期和升档失败观察期，失败降回后再起冷却，交接等待不消耗这段保护。

P wire 保留五字段并要求显式 quality、正整数 command 和当前 scene；scene 隔离连接与转场。旧回调由连接身份屏障拒绝，同 command 不得改载荷。AS2 执行成功才回显 command；Host 随后等待同高度画质变化也适用的重绘/新捕获及原生预算提交屏障，最后确认档位。尺寸失败进入现有呈现错误路径，不能只改 HUD 目标值。CAS 候选替换普通游戏的传统锐化分支，两项画面偏好由 Host 独立保存，AS2 的画质和玩法权威保持原合同。

验证入口：`scripts/run-render-schedule-tests.ps1`、Host `RenderScheduleTests` / `RenderApplicationTests` / `PerformancePolicyTests` / `NativeVisualBudgetTests` / `WorldCompositorTests`，以及设置面板既有完整门。固定开发入口沿用根 `本地开发启动.cmd`。人验合并为三项：设置保存/撤销和重启读回；自动/固定下实际尺寸与画质变化；全屏、窗口缩放、DPI 与连续鼠标操作期间的清晰度和交接观感。下面保留首版历史实验，旧倍率和固定档编号不再代表当前设置入口。
### 2026-09-21 首版斗兽粗对照

同一开发配对（含 x64 输入桥）、现有角色 `fs`、1600×900 输出、Intel UHD 630 合成；近战/远程/混合各两场，所有批次均完成六次运行。以下是新鲜 admitted AS2 样本的推进帧数/耗时加权 FPS，长帧定义为超过 100 ms：

| 策略 | 平均游戏 FPS | 长帧计数 | 最长帧 ms |
|---|---:|---:|---:|
| 100% MEDIUM，固定 softU=0 | 17.36 | 39 | 444 |
| 75% MEDIUM，固定 softU=0 | 18.70 | 18 | 495 |
| 75% LOW，固定 softU=0，锐化 0.15 | 21.01 | 10 | 374 |
| 自动档，联动既有 softU 预算 | 23.01 | 8 | 467 |

这组短样本中，75% MEDIUM 比原尺寸约高 8%，75% LOW 约高 21%，自动档约高 33%。自动档还改变特效预算并降到 67% LOW，不能把全部差异归给分辨率。阵容相同，但战斗随机数和 CPU 动态频率未完全锁定；不作为硬件普遍收益、单核算力提升或最长卡顿已消除的证明。第一版只确认杠杆有效且调度真实生效，暂不据此精调阈值。

上述四组采样当时均处于字体目录回退状态。随后确认字体投影仍绑定 CRLF XML，而仓库源已是 LF，导致伤害数字从 Arial Black 进入微软雅黑应急回退；已通过生成器修正投影并在真实启动日志确认 `Gate E catalog ready assets=14 roles=30`。性能表保留为修复前的同条件对照，不冒充字体恢复后的重新测量。

字体修复后的 `RuntimeFontCatalogTests` 14/14 通过，Host 全量 5654 项中 5650 通过、4 项原有跳过、0 失败。实际重启使用原配套 Core，字体数据修复无需重编 AS2 或 C#；当前伤害数字观感交回维护者验收。定向与全量日志分别为根 `tmp/flash-compositor/font-fix-focused.log`、`font-fix-full-tests.log`，取代下文历史轮次的字体失败状态。

额外执行的 fontctl 工具套件为 31/33：一项仍断言 28 个角色，而现有 XML/Host 合同为 30；另一项 usage 审计发现既有 sleep-panel/blackmarket 字体字面量及嵌套 node_modules 样式。两项与本轮 XML 哈希修复分别记录于 `font-fix-fontctl-tests.log`、`font-fix-audit.json`，未据此宣称工具套件全绿。本次 `validate`、`generate --check` 与运行时字体加载均通过，总记录为 `font-fix-acceptance.json`。

原始四组为根 `tmp/flash-compositor/render-medium100-final-1789998802316`、`render-medium75-final-1789998538576`、`render-low75-final-1789999046648`、`render-auto-final-1789999380464`。各自包含 PID、六件配对哈希、启动配置、manifest、完整渲染日志与 arena 原始结果。此前没有 arena Ready 的早期样本无效；更早未含输入桥的 100% 数据不混入本表。

机器已跑通 75% 下普通窗口/最大化后的首次床铺点击、取消返回、拖出松手，以及 LOW 缩放下最小化恢复。完整连续移动、攻击和剩余 AS2 功能界面的拖拽手感，以及换档时细线闪烁、模糊/锐化接受度，仍属于下一人验节点。

自动档实战记录确认降到 67% LOW，负载结束后逐档回到 100% MEDIUM；当前配置已恢复 `fixedStage=-1`。本轮总证据为根 `tmp/flash-compositor/drs-acceptance.json`，恢复过程为 `drs-recovery.log`。AS2 focused 17/17、最终 publish Compiler 0/0、664 个类的 single-ownership 通过；Host 相关 25/25，全量 5654 项中 5639 通过、11 项既有字体域失败、4 跳过。原生 GPU 四组路径与五个非法 CLI 回归通过，输入 broker 的两个非法参数/窗口用例通过。文档巡检通过并保留既有告警；这些结果不替代上述人验或正式部署。

## 恢复等待与换档抖动修正（2026-09-21 人验反馈）

维护者已确认字体表现正常。本轮反馈的恢复过慢对应两处逻辑：约 30 FPS 的正常窗口波动会被旧“不得下降超过 0.25 FPS”条件反复清零，鼠标手势也会重置统计。现已改为上文的持续余量计时与短暂回落扣减，鼠标只延后真正的尺寸变化。最终游戏记录中，四次升档请求间隔约 7 秒，从 67% LOW 正常回到 100% MEDIUM；后台、暂停及实际长帧仍不会被当作恢复余量。

换档时先同步冻结 copy/Present，再由 Flash 重绘确认和捕获时间门槛交接裁剪，消除“已改变源尺寸却仍按旧裁剪更新输出”的竞争窗口。输入桥复用本轮同尺寸的 WM_PAINT 完成记录，避免无条件补画。曾尝试省略 Win32 自身重绘，但捕获恢复实测超时，已撤回；对应 `render-handoff-final-1790002619815` 记录无效并附 triage，不计入交付证据。采样器现在也会将任何 `world_compositor_failed` 判为无效，而非只看有多少 FPS 样本。

最终三场实战与恢复记录为根 `tmp/flash-compositor/render-paint-reuse-1790003508584` 和 `drs-handoff-fix/paint-reuse-runtime.log`，无捕获错误，已恢复 1600×900 源尺寸。源窗口及重绘确认阶段，恢复档约 9–32 ms，重负载降档约 115–140 ms；这些数值不包含后续取帧和屏幕扫描，不能视为端到端延迟或保证完全无停顿。抖动的实际观感仍待维护者醒后复验。

原生 `suite-20260921-224610-819` 四组源/适配器路径及五个非法 CLI 均通过，新增约 3 秒冻结期间零 Present、恢复后采用新裁剪的检查。新增的帧率抖动/短暂回落测试与既有合成测试共 27 项通过；最终 Host 全量 5652 通过、4 项原有跳过、0 失败。汇总为根 `tmp/flash-compositor/drs-handoff-fix/acceptance.json`。测试游戏已正常关闭，正式 runtime 未部署，使用本文配套开发入口继续人验。

## 连续呈现需求与恢复预算（#432 候选）

最后核对代码基线：commit `a5ecde83ccfae95fce0769dc7276e772ec3f3152`。候选状态与实际执行证据见 [#432 云端交接](../../../docs/reports/issue432-cloud-handoff-2026-12-10.md)；不代表正式 Runtime 已发布或原生验收通过。

恢复的唯一 10s 预算由 `CaptureRecoveryTransaction` 管理。Program 的现役呈现 gate（含 PanelHost 的导航/queued owner 投影）和 owner/anchor 可见性决定 demand；合法面板抑制、最小化、隐藏使旧计时事务退役，重新要求世界时建立新事务。Native Active、0×0、layout/DRS、generation 与 source rebuild 不构成需求撤销，不能滚动延期。精确 10000ms 时超时优先于成功；只有显式 retry 清除 fault。

**面板交接遮挡（2026-12-25）**　从已显示的游戏世界进入面板时，Host 在暂停捕获前给现有世界输出加上不透明的恢复遮挡层。这个窗口只负责挡住 Flash 源图，原有指针取消、暂停、输入权限和恢复条件保持不变。回到游戏时，若同场景的夜视装备已经变更，先提交成像参数，再恢复捕获。通过原有新鲜呈现检查后才撤去遮挡。普通隐藏与最小化仍走原来的窗口隐藏路径。

夜视请求尚在交接或上一个已应用档位仍为夜视时，面板用纯暗色背景，不抓取带单位标记的 Flash 原图，设置页也不生成该次入场预览。其他档位继续沿用原图快照。排查时对照 `world_recovery_cover`、`world_compositor_demand`、`world_compositor_geometry_recovered` 和 `panel_backdrop`。这些事件反映 Host 的操作顺序，检查实际遮挡还要观察世界输出窗口的可见性和画面。

计时退役不释放业务/捕获暂停，也不授予输入。恢复继续要求原 generation/extent/mapping/output/freshness 与真实 Present；repaint 在 await 内外复验 demand、source/scene/layout/embed/connection/generation。输入桥初始化按既有 source revision 而非 repaint revision 归属；旧成功/异常退役，现役错误仍 fail closed。capture pause 只释放本对象保存的 exact claim，允许按现役 AS2 合同释放历史 scene 的原 claim，不引入通用 unpause。

无 WinForms 的机器可运行 `dotnet test launcher/tests/RecoveryLifecycle.Host/RecoveryLifecycle.Host.csproj -c Release`，它直接链接生产组件及 Guardian 同一份测试。实际 Host 集成、冻结基线断言反例与全量串行回归见候选 CI；真实 WGC/Flash、无露帧与物理键鼠验收仍按交接矩阵执行。

## 颜色与预设

参数表仍来自现有 `data/environment/color_engine_preset.xml`。C# 保留 `ColorEngine.composeColorMatrix` 的组合顺序、色相系数和 0–255 偏移单位，最终转换到 shader 的 0–1 偏移。使用颜色矩阵滤镜的设计语义，不拟合旧基础颜色变换。

`launcher/data/world-lighting/preset.json` 是版本化的宿主预设入口。`version=1 / algorithm=legacy-matrix-v1` 为既有矩阵路径；`version=2 / algorithm=lut-set-v1`（2026-09-25 起，默认 hardlight-dusk-v4）加载同目录 CF7LUTSET v1 二进制（32³×10 档 + 内嵌 SHA-256 完整性字段，格式权威注释见 `tools/lut-lab/lib/lutset.js`），v2 的任何加载失败（文件缺失/格式/哈希不符/字段非法）都回退 legacy 矩阵并打警告日志，回退方法即改回 version 1。Gamma 范围 0.25–4（LUT 模式 gamma 语义已内嵌于 LUT，该字段仅服务 legacy 回退路径）。曲线、选择性饱和度尚未实现，后续工具仍编辑同一预设体系。

lut-set-v1 的宿主配对：原生按上游加性 ABI 3 惯例新增 `ProbeSetLut`/`ProbeClearLut` 导出（既有导出面与 ProbeStats 布局不变，ABI 号不升），配套 Host 以严格 Export 拒绝未配对旧 DLL（与 `ProbeGetCaptureSize` 同模式）；`ProbeGrabLatestFrame` 行为不变（合成套件 grab-check 阶段回归覆盖）。

LUT 实验室的「试用荧光夜视」（2026-10-12）使用打开面板前的游戏抓帧：A/B 都选当前 XML 夜视，B 再叠加荧光轮廓，默认底图保留 15%、亮绿 `#75ff7e`、线条强度 2、粗细 2.2、光晕强度 1、范围 1、碎线抑制 1。保留所选光照等级，可用单图、分屏、差值、十档胶片条及 A|B 联动检视比较；参数折叠栏允许切换原图底色或只看荧光。关闭面板后换场景，再打开即可换一张入场抓帧；面板打开期间世界捕获仍按原策略挂起。

荧光参数保存在现有工具台 localStorage 中，旧记录默认关闭。描边属于空间后处理，保存的 LUT 集合仍只包含调色；手动预览不改写装备配置或玩家存档。“设备预设”从同一 XML 读取八组已分配配置，并在 B 加载对应调色与轮廓。单位填色、遮挡和强光反应在游戏中换装验证，静态抓帧不按 RGB 猜单位。开发与人验继续使用根目录「本地开发启动.cmd」，不新增独立游戏入口。浏览器 harness 的假抓帧及假调色仅验证面板接线，不代签生产抓帧或实机观感。

### 夜视功能分配与成像顺序

`data/environment/color_engine_preset.xml` 的 `VisionEffects` v1 是唯一配置源：Flash 读取单位填色，Host 读取原生相机参数，工具台读取预览描述。现有调色表、装备资格、光照范围、扫描 Debuff、奖励和价格沿用原逻辑。

| 预设 | 图像辅助 | 定位 |
|---|---|---|
| 夜视仪、浅绿夜视仪 | 严格单色绿磷 / 青绿色带，保留原始底图细节，无环境线，较弱独立单位外轮廓 | 绿磷单色型 / 青绿单色型 |
| 浅红夜视仪、浅蓝夜视仪 | 暖 / 冷色调灰阶底图、带内部细节的白热单位与暗色外缘，无环境轮廓 | 白热目标型 |
| 中级夜视仪 | 轻度暗部提亮与微褪色保色底图、弱单位外缘、无扫描线 | 中级保色型 |
| 高级夜视仪（幻影） | 保色暗部曲线、轻微冷青偏色、缓慢漂移的水平细纹、清晰移动前沿与柔和拖尾、极弱单位外缘，无填色和环境线 | 冷青扫描型 |
| 剑圣视觉三阶 | 很轻的两种辅助 | 自然增强型 |
| 剑圣视觉四阶 | 无轮廓、无填色，保留完整底图 | 真实视觉 |

夜视启用时，世界、氛围、局部光源、天气、弹道与枪口特效先完成中性合成，再经所选夜视 LUT、荧光轮廓和强光响应，最后绘制 Native HUD。普通光照路径保留原顺序。Host 将相机参数、调色和 LUT 原子提交；worker 用同一个快照，换装时不会混用前后两种成像顺序。`world_lighting` 增加配对字段 `visionVersion:1` 和 `visionActive:boolean`；模式名称本身不授予夜视资格，场景就绪与捕获 fence 仍有效。

高级预设的可选 `VisionEffects.ShadowLift` 范围为 0–2，缺省为 0。Host 在现有 32³ RGBA8 LUT 烘焙中按亮度施加暗部增益，RGB 使用同一增益以保留色相；黑色勾线附近渐进旁路，亮部按最大通道保护，不添加灰白偏移。相机缓存同时比较矩阵与此曲线强度；工具台 XML 烘焙使用同一实现。`light=7` 仍短路恒等。该参数不增加原生 ABI 字段、每帧 LUT 上传或 GPU 通道；只有调色快照改变才重新烘焙。幻影不持续重绘单位材质，锐刻的白热成像作为独立风格保留，剑圣四阶继续完整原生视觉。

可选 `VisionEffects.Phosphor` 为 `位置:R,G,B;…` 单色色带（2–8 个节点，位置从 0 严格递增到 1，通道 0–255，畸形即拒绝）。支持的 Host 在同一 LUT 烘焙中先求矩阵输出亮度，再除以矩阵自身的白色增益（保留给旧 AS2 矩阵路径的绿色乘数不会压暗色带输入），按色带取色；此时色带自带暗部曲线，`ShadowLift` 不再叠加，仅供不支持色带的旧 Host 使用。`light=7` 仍短路恒等；相机缓存额外比较设备身份与色带引用，矩阵相同的两种设备也会重新烘焙。两档绿色与两档白热保留原始底图，关闭环境描边。绿磷和青绿的矩阵对比度分别为 4 和 2，色带在曝光 0.035 处增加暗部节点，使深灰材质与黑色勾线分开。

**夜视协议兼容（2026-12-25）**　Host 仅在本次连接的原生天气通道可用、单位遮罩和样式导出齐备时，在 `weather_caps` 中附带数值 `unitMaskVersion:1`。AS2 同时要求 `native:true` 和该版本才会发送 U1、写入单色色度标记。旧 Host 会把未知段并入前一段链弹或灯光数据，因此缺字段、未知版本或断线时都关闭这两项，保留原有夜视着色。重连后按新协商结果重建滤镜。

**语义单位遮罩与单位分离（2026-12-24）**：`UnitMaskBridge`（AS2）只在夜视激活、原生宿主可用、档位 `UnitSeparation>0` 且本帧链弹段携带帧标签时，在 F 包追加 `\x0B` 段 `U1|frame|count|x0,y0,x1,y1,class,heat;…`（gameworld 世界坐标 AABB，主角优先，上限 64，类别 0 主角/1 友军/2 敌人/3 中立）。C# 严格解析，只在与同帧 F5/F8 identity 一致时随 `BulletFrame` 之前同锁提交 `ProbeSetUnitMask`；原生按 MapForeground 先例在 8 帧历史中精确匹配源帧标签，用 instanced 软边圆角矩形写入 ≤512×288 R8G8 遮罩（R 权重、G 类别），未匹配帧保持上一匹配遮罩，未同步或无行时完全旧路径。`getBounds` 计入隐藏子剪辑、不含滤镜外扩；遮挡不感知，墙后单位在夜视中可见按产品决定视为特性。消费者：NFPS 在调色前令 `raw*=lerp(1-UnitSeparation,1,unitWeight)`。单色（`Phosphor`）档位上 `NightVisionUnitTint` 给单位矩阵加亮度中性的色度标记（R/B +36、G −36×0.2848/0.7152，白热预留 R/B 余量），色带 LUT 丢弃色度故不可见；遮罩内只保留 `min(R,B)−G` 达标的像素，盒内雪地等同亮环境随环境压暗。彩色档（中级/高级）无法隐藏标记，不启用分离。新导出 `ProbeSetNightVisionUnits` 承载 8 浮点样式：分离、软边、色度标记、白热底线、曝光 key、曝光下限、颗粒、暗角；旧 DLL 缺导出时降级为无分离。

**场景曝光与设备质感（2026-12-25）**　`ExposureKey`（0–1，0 关闭）和 `ExposureFloor`（0.3–1，默认 0.72）只在平均亮度高于 key 时按 `(key/avg)^0.6` 降低增益。它与真实光源引起的增益相乘，亮墙本身不会产生眩光。六种夜视的光源增益下限为 0.96–0.97，压暗时间常数为 0.09–0.11 秒，恢复时间常数为 0.36–0.48 秒。这个下限只限制光源引起的全屏压暗，亮场适应和局部强光仍单独起效。

两档白热关闭场景测光，`UnitSeparation=0.52` 将完全非单位像素的调色前曝光限制在 0.48 以内。`UnitStrength=0.67` 与单色标记的通道预留使不透明、无遮挡的白热单位在理想输入下覆盖约 0.518–0.859，给深色布料、装甲和武器保留较宽的明暗范围。半透明边缘、受击变色和局部光源可改变实际范围。色带在 0.47 和 0.52 之间衔接环境与单位。

四种轻档显式设 `Grain=0`，原生跳过动态颗粒。绿磷、青绿的 `Vignette` 为 0.10，暖白热、冷白热为 0.08。中级与高级没有颗粒或暗角。保留旧配置的可选字段和原生接口，HUD 在这些效果之后绘制。

可选 `VisionEffects.ScanStrength` 为 0–0.08，缺省 0；沿用 16-float 相机入口的原保留槽 15，两端成对构建。幻影使用 0.012，水平细纹项在采样覆盖衰减前的振幅约为 0.6%。细纹每轮向下漂移八个逻辑像素，扫描前沿带着九十六逻辑像素的渐淡拖尾，七秒完成一轮。周期由原生 Stage 真源生成到工具台，前沿在采样覆盖下平滑，进入和退出均在画面外完成。纹理采用屏幕逻辑坐标，在调色与轮廓之后、强光增益与过曝之前相乘，不进入结构检测；黑色不被添加亮点，HUD 在此阶段之后绘制。屏幕导数按输出像素覆盖平滑削弱细纹，低于采样极限时淡出。仅最终相机着色器增加运算，无额外纹理、GPU pass 或 LUT 上传；场景、设备切换与捕获中断重置扫描相位。工具台通过共享生成的纹理函数预览，仪器扫描可单独调节，胶片条仍静态；关闭面板释放动画，隐藏与检查图像时暂停，减少动态效果偏好下保留静态纹理。

过滤的高斯权重在三角形顶点阶段计算并平坦传递，保持原系数、求和顺序、邻域与采样方式；像素阶段复用权重，工具台由同一真源生成。未启用环境描边时不分配或清理 edge/halo 缓冲，保留原有去纹理 guide；显存统计只计实际持有的纹理。性能对照使用 GPU timestamp/disjoint，相同复制基线、预热与有效区间；历史画面重放另行核对像素一致性，不能从该组件时间推导实战帧率。

`NightVisionUnitTint` 只给实际单位的 `man` 追加自己拥有的 ColorMatrixFilter，不按截图颜色选目标，也不绘制背景/阴影/血条。保留 alpha、遮挡、其他滤镜和当前 ColorTransform；角色死亡、隐藏、换装、断线、场景更换会释放自己的层。同名 MovieClip 重建用对象 token 隔离旧 owner，外部替换滤镜时在有界周期修复。填色只在已配对原生呈现可用时启用，不触碰 Buff 或存档。能力门读取 Host 连接确认本身，不能使用还包含天气类型判断的 `isNativeEnabled()`；晴天和室内同样需要填色。`UnitStyle=whitehot` 将单位 RGB 归为中性亮白，强度控制亮度下限与剩余明暗；不按截图颜色检测目标。`UnitOutlineStrength` 可独立配置单位外轮廓，未提供时沿用环境线强度；`UnitOutlineWidth` 可独立指定逻辑线宽，未提供时沿用环境线宽。轮廓型通过集中单位 alpha 外缘并适度提亮绿色底图，使角色线经底图去纹理与 LUT 后仍可辨；不向轮廓型添加单位填色。强度大于 0.8 时增加外缘浓度，清理签名同时包含此浓度。目标型不画环境轮廓；锐刻等浅红预设绑定装备使用白热风格，旧内部预设名保留以兼容装备资格。

强光响应读取实际动态/静态 HDR 光源场，不从白色墙面推断光源。局部过曝会冲淡单位填色与轮廓，全局增益快速下降、较慢恢复；高阶阈值和恢复更宽容。暂停/恢复、场景或设备切换重置曝光历史。轮廓使用连续梯度、分数线宽及双线性采样，掩码最多 1024×576，随输出放大不会增加细碎像素线。

环境描边的“纹理抑制”使用独立结构输入：可分离高斯初始引导、两轮 joint-bilateral 重建、局部方向一致性与纹理密度、沿切线的连续细线支持。它压低高对比碎石和连通网格，不依赖短连通块删除；RGB 主导梯度保留仅有颜色差的边界。增强型夜视也用同一引导图过滤底图；仅抑制边缘而保留原始高频底图，仍会让调色把地面颗粒拉亮。底图保留率小于 1 且纹理抑制大于 0 时启用底图滤波，强 RGB 边界保留原图覆盖。底图保留率为 1 的真实视觉完整旁路此滤波。抑制归零时跳过结构重建并释放附加纹理，返回原始连续梯度检测；当前六种夜视均关闭环境描边，底图保留率为 1，跳过引导图与浮点边缘特征计算。

纹理密度同时使用绝对梯度和相对当前边缘的梯度，避免低对比碎石绕过纹理判断。重建图只决定原始边缘是否保留，不替换其位置；弱残余只保留很低下限，不做整体对比恢复，避免被舍弃的地面颗粒重新变亮。持续结构和稀疏连贯细线仍取原始梯度，人物外轮廓由独立身份层补偿。静态抓帧必须复核人物、枪械及敌人可辨认度，背景描边能量下降本身不能判为视觉验收通过。

人物外轮廓由 `NightVisionUnitTint` 在 `man` 的实际透明形状上增加一层窄 GlowFilter，再进入世界光照、夜视调色和强光响应。它与环境去纹理分开，仍保留衣服材质、受击 ColorTransform、透明度、遮挡和外部滤镜。只有配置了单位外轮廓的设备才添加这一层，角色隐藏/死亡/重建、切换设备、断线或转场时释放自己的填色和外轮廓；不传输单位截图或改变玩法字段。环境纹理与同尺度细线仍存在取舍，人物内部细节由底图和连续细线规则保留，外轮廓不依赖环境纹理判断。

原生算法的唯一编辑源是 `NightVisionShader.h` 中的 `NV_STRUCTURE` 块。修改后执行 `node tools/generate-night-vision-structure.mjs`，它将相同结构算法生成到现有 `lut-lab-renderer.js`；`--check` 检查同步，GPU runner 也执行该检查。工具台只预览抓帧中的环境效果，静态抓帧不能补出单位身份层。GPU 工作缓冲最多按 1024×576 分配，结构处理没有正常帧 CPU 回读；附加两张 RGBA8 引导纹理；只有环境描边需要 RGBA16F 特征纹理，随尺寸、抑制或禁用状态回收。工作台选定设备预设时，按相同底图保留率/抑制条件启用底图去纹理；手动旧状态保持原有行为。验证必须包括完整底图而不仅是边缘掩码。

新 Host 要求配套 ABI 12 扩展 `ProbeSetNightVision`，不能混用旧 DLL。验证入口为 `scripts/run-world-lighting-tests.ps1`（真实 Flash 单位与生命周期）、`launcher/native/tests/run-nightvision-tests.ps1`（真实 D3D 像素/曝光/LUT）、`launcher/tests/run_tests.ps1`（Host 回归）和 LUT 浏览器 harness。fixture 的耗时不等于实战 FPS，实机观感仍由游戏换装与强光场景验收。候选构建后核对 `automation/dev.ps1 -Status`；正式 runtime 推广另需授权。

捕获已经把天空、地图和角色合成；RGB 算法可对应，容器滤镜与最终图像后处理不承诺逐像素一致。输出保持不透明，不能复原已经混合掉的独立图层透明度。AS2 天空的旧整体光照同样卸载，天空自身渐变保留，避免重复压暗。设置页旧“滤镜渲染”控件退役，历史保存字段继续兼容读取，不再选择两套渲染器。

## 启动说明、权限与失败

启动页说明只在本机处理本游戏窗口、不录制或上传。进入启动流程时申请 Windows 官方无边框能力，再按结果设置 `IsBorderRequired`。本机 build 26200 的非打包 Win32 开发运行返回 Allowed，未额外弹窗，已观察到黄色边框消失；不外推所有系统都无提示。拒绝或不可用时保留系统边框，不绕过策略。

参考：[Win32 窗口捕获](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow)、[无边框授权](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscapturesession.isborderrequired)、[点击穿透](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features)。

捕获和有效 AS2 视觉状态是新显示链路的运行要求。启动超时/原生失败会隐藏游戏、给出明确错误并正常关闭该次运行，不静默回到全亮世界；设备丢失的自动重试尚未实现。面板/最小化恢复已经走重建路径，不把仍持有旧帧池当作恢复成功。

## 验证与人验

AS2 focused：`powershell -File scripts/run-world-lighting-tests.ps1`；Host focused：`WorldCompositorTests`；全量：`launcher/tests/run_tests.ps1`。独立 GPU 小样仍可用 `build.ps1 / run.ps1 / test.ps1` 排查捕获与设备，不是游戏的启动前置或玩家菜单。

天气隔离预览可用 `powershell -File launcher/perf/flash-compositor/run.ps1 -Source fixture -Weather slash -WeatherIntensity 0.6 -WeatherScale 1.5 -WeatherPanX 85 -Duration 20 -Build`；`-Weather` 仅接受 `none/rain/snow/dust/fog/slash`，`-WeatherScale` 与 `-WeatherPanX/-WeatherPanY` 可检查镜头缩放、平移后世界锚点是否跟随，报告记录这些输入。雨花复用 AS2 的 Ymin/Ymax 纵深地面带，不复制地形碰撞。该夹具使用独立 WinForms/Flash 来源，不读玩家存档；其画面与帧率不代签游戏场景观感或性能。

氛围隔离预览可用 `powershell -File launcher/perf/flash-compositor/run.ps1 -Source fixture -Atmosphere medical -Duration 8 -Build`。可选 `alert/medical/industrial/toxic/corrosion/cold-iron/ambush/banquet/blood-moon/incense/custom`；报告记下编号，旁边的 PNG 是 P 输出区域截图。命名预设使用各自的低强度动效，自定义项使用参数色。氛围在主场景 shader 中跟随光照调色一次绘制；天气粒子仍在其后绘制。截图只证明夹具当前画面，不能替代游戏内遮挡与可读性人验。

视觉目录来自 `data/environment/presentation_presets.v1.json`。`-VisualPresets <另一个 JSON 路径>` 可以在**同一**夹具／原生 DLL 上预览纯数据调参；报告的 `visualCatalogSha` 与 DLL SHA 分别标识内容和程序。正式目录改动先跑 `node tools/validate-world-presentation-presets.js --check`，再对雨、雪、刀光、命名氛围的目标场景复查。改绘制算法或新增 shader family 仍需要配对二进制候选。

LUT 与天气/氛围联调可运行 `powershell -File launcher/perf/flash-compositor/run.ps1 -Source fixture -Weather rain -Atmosphere medical -LutSet launcher/data/world-lighting/hardlight-dusk-v4.lutset -Auto -PhaseSeconds 3`。探针加载真实 lutset 并核对 SHA，自动像素证明按相同 3D LUT 的三线性采样计算期望值；报告同时记录 `lutSetSha`、视觉目录 SHA 和原生 DLL SHA。证明仅覆盖该隔离夹具，实际关卡观感仍需人验。

机器已检查默认启动、真实 socket 光照快照、床铺 hover/click、休息面板取消与捕获恢复、最大化、最小化恢复。Computer Use 对 WebView2 子窗口的坐标点击存在目标进程限制，未以脚本绕过；休息确认、夜视装备切换和完整战斗手感不冒充已验收。

本轮人验集中在：连续移动/攻击手感；切屏、窗口移动和缩放有无明显闪烁/错位；室内外/昼夜/夜视是否存在无法游玩的可见度问题。允许色彩效果较大变化，预设美术精修留给后续工具。

## 转场连续性修正

用户人验报告转场瞬间丢失调色。已定位到 Host 把 `Ready=false` 同时用作停止捕获和隐藏输出的条件；这会露出已卸载 AS2 调色的原始窗口。修正将场景状态与显示层生命周期分开：保留有效调色，继续最新帧呈现，收到有效新场景状态后再做短暂适应。晚到的旧场景和旧 sequence 仍拒绝。

适应时长使用等待时长的指数平滑并钳在 80–180 ms；它仅控制颜色插值，不是保留旧调色的超时。Ready 状态先进入待交接槽，捕获帧的 QPC 时间达到首次 Ready 接收时间且裁剪尺寸有效后才采用；同场景心跳更新目标，不反复延后时间门槛，更晚场景会废弃旧目标。该检查证明帧的新鲜度，不能证明像素已经属于指定场景；目前没有随图像传递的 scene 标记，也没有状态与像素的原子提交。

本实现不增加固定画面队列、不推测新场景内容或夜视资格。等待超过 10 秒只记一次诊断，不因地图加载较慢自动关闭游戏。面板遮挡、最小化和实际窗口几何变化仍按原生命周期暂停/恢复，不把本次状态机回归当作这些路径的全部视觉验证。

加入捕获时间门槛后，Host 相关 13 项通过；全量 5642 项中 5627 通过、11 项既有字体失败、4 项跳过。配套开发构建已刷新，AS2/SWF 与原生源码未改；实际严重卡顿转场是否改善仍待玩家复验。新构建配对和源码证据为根 `tmp/flash-compositor/frame-fence-acceptance.json`；此前仅保留调色阶段的历史证据为 `transition-acceptance.json`。

## 第二阶段本机结果与人验交付

证据文件：根 `tmp/flash-compositor/world-acceptance.json`；开发配对哈希：`tmp/flash-compositor/game/development-pair.json`。实际运行是本轮 Core.exe apphost 与配套 asLoader，正常路径像素回读为 0。最后发布 asLoader 为 1,370,956 bytes，新鲜 Compiler 0/0；AS2 focused 12/12、strict single-ownership 通过。Host 全量 5635 项中 5620 通过、11 字体域失败、4 跳过；本轮相关 focused 44/44。Bootstrap Edge 27/27，设置页最终两尺寸 116/116；设置静态总入口停在既有 cheat-help 缺失 `shownpc` 文档断言。设置视觉首轮出现一次 1600 宽度测成 1592，原始基线与当前源码复跑均通过，保留首轮记录。

最终 GPU 回归为 `tmp/flash-compositor/suite-20260921-163421-486`，两种源 × Intel/NVIDIA 四组及五个非法 CLI 用例全部通过。游戏实际绘制适配器仍为 UHD 630，尚未验证独显游戏路径。

固定宿舍环境光照 2.5、同一专用角色、1600×900、静止约 30 FPS，各采样 20 秒：

| 进程 CPU 时间，换算成一个逻辑核的占用 | 旧正式 Core + 迁移前 asLoader | 本轮开发 Core + 新 asLoader |
|---|---:|---:|
| Flash Player | 38.8% | 44.3% |
| 主 Host | 56.8% | 60.3% |

这组短样本**没有证明 AS2 CPU 卸载收益，反而略高**。它是两条完整运行链的进程 CPU 对照，不是纯 AS2 脚本计时，未控制 CPU 动态频率，也没有测战斗慢帧分布；不能解释成单核吞吐提升或路线已失效。像素效果采用原滤镜矩阵，和旧基础颜色变换不要求相同。原始记录为 `world-baseline-night.json` 与 `world-native-night.json`，GPU 计数只采了单个瞬时点，不充当平均负载。

新版夜间游戏日志采样中，宿主取帧后提交复制/调色/绘制的中位数约 0.19 ms，Present 调用约 0.095 ms；这是 CPU 调用墙钟耗时，不能代替 GPU 执行时间、完整 WGC 成本或输入到显示延迟。修正节拍累积漂移后，实际连续捕获/呈现约 30 FPS。

测试临时修改的天气时间与宿舍光照配置均已按原始哈希恢复；五个原有玩家槽位的 JSON/SOL artifact-set 未变，原角色选择偏好已恢复。新建测试角色保留。机器检查不替代连续移动/攻击、完整 Alt-Tab/多屏 DPI、夜视装备切换和重战斗峰值的人验。

以下为第一阶段历史小样证据，不能用于代签当前 ABI、二进制、默认接管或卸载收益。

## 2026-09-21 独立小样历史结果

环境为 Windows 11 build 26200、i7-9750H、32 GB、UHD 630 + GTX 1650 4 GB；保持原驱动与系统显卡设置。最终串行报告位于根 `tmp/flash-compositor/suite-20260921-121801-262`，四组均通过；五个非法 CLI 拒绝用例也通过。

| 源 | 实际绘制适配器 | 捕获帧 | 呈现次数 | 三模式像素最大误差 |
|---|---|---:|---:|---:|
| 可控动画 | UHD 630 | 549 | 553 | 0/255 |
| 可控动画 | GTX 1650 | 554 | 557 | 0/255 |
| `bigmovie1.swf` / Flash Player 20 | UHD 630 | 544 | 550 | 0/255 |
| `bigmovie1.swf` / Flash Player 20 | GTX 1650 | 688 | 692 | 1/255 |

四组自动实验各有 18 次诊断单像素回读。另一次 Computer Use 交互检查真实 AS2 影片与三个按钮，报告为 `tmp/flash-compositor/visual-final.json`：1345 个捕获帧、1338 次呈现、0 次 CPU 像素回读，自有 Flash 正常关闭。Computer Use 目视检查不是用户手感或光照设计验收。

实际结论：被其他不透明窗口遮挡后仍有连续捕获；移出屏幕、隐藏及最小化会停止更新，切换时可能残留少量在途帧；恢复及源尺寸变化可以重新出帧。此结果否定本机“屏幕外源持续捕获”的旧前提。后续游戏版本据此选择源窗口留在可视屏幕范围内并被输出覆盖，验证见下一节。

验证只涉及窗口化小样与现有 AS2 影片，没有修改/编译 SWF，没有载入玩家存档，未证明真实战斗帧率收益、1080p 吞吐、输入到显示延迟或正式显示替换。报告内托管/原生哈希与本轮最终产物一致；重建后应重新绑定实测，不把历史计数当新构建结果。

附带回归：Launcher 全量 5629 项中 5614 通过、11 失败、4 显式跳过；失败均在本轮未改动的 `RuntimeFontCatalogTests`，单独运行该类仍为 3 通过/11 失败，包含 `host_not_allowed:github.com`、字体解析返回空及后续空引用。未据此修改字体域，也不声称全量通过。独立小样目录不在 Launcher 的 Compile items 中；后续新增的 `src/Guardian/ExperimentalCompositor` 则参与 Host 编译。文档治理通过，保留其既有非阻断警告。

## 2026-09-21 第一阶段实验开关历史实测

实际路径、进程与本轮开发二进制/关键源码哈希记录在根 `tmp/flash-compositor/game-evidence.json`，日志节选为 `game-observation.log`，不充当正式 runtime identity/closure。实际运行 `tmp/flash-compositor/game/CRAZYFLASHER7MercenaryEmpire.Core.exe`，专用槽位 `cf7_e560a141e8e74422b5be154ddd42`，未提升为正式 runtime。最终 DirectComposition 版本在 13:22:45–13:32:31 开启实验，日志最后一条采样有 16514 个捕获帧、16427 次成功呈现；这些是混合菜单/面板/窗口状态过程的累计计数，不是战斗性能基准。

- 实际菜单开启、原画/夜间/夜视切换、关闭恢复普通显示通过；HUD 保持原色，未出现递归捕获自身。
- 合成开启时床铺 hover 和点击打开休息面板通过，Escape 取消并恢复显示；最大化后同一路径再次通过，没有执行休息确认。
- 窗口化 1600×900、最大化对应 1920×991 捕获区域、返回窗口化与最小化恢复有本轮截图/日志；后者最小化期间停止出帧，恢复后重新更新。执行了标题栏拖动，最终画面贴合；不据此证明拖动全程无抖动。
- 五个原有槽位的 JSON/SOL artifact-set 与运行前一致，选择偏好仅恢复原 `lastPlayedSlot` 字段；新测试角色保留。证据在根 `tmp/flash-compositor/protected-saves-verified.json`。
- 第一阶段最终原生源码的小样回归位于 `tmp/flash-compositor/suite-20260921-133349-014`：两种源 × 两种 GPU 及五个 CLI 拒绝用例全部通过。该报告仅证明独立小样路径，游戏 DirectComposition 路径以本节真实运行观察为准。
- Host 开发构建通过。全量 5631 项：5616 通过、11 字体域失败、4 跳过；最终相关 222 项复跑全通过。第一次相关复跑还出现一次既有 `CharacterBuildPreparationArmTimeoutPreservesAnUnclosedExactBuild` 定时断言失败，关闭游戏后相同测试集复跑通过；没有修改该业务或掩盖失败记录。

未完成：真实战斗/长按键手感、端到端延迟测量、多显示器不同 DPI、独显游戏路径、设备丢失恢复，以及 Alt-Tab/任务栏/切屏等完整“单一应用”人验。当前仍保留既有 HUD 窗口并新增实验输出窗口，不能把一体化观感或合成层数瓶颈已解决写成结论。
