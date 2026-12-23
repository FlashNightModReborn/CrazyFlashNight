# 关卡过场 #43

关联 #526。主游戏和关卡逻辑仍在 AS2。运行包只处理 16 部登记的 AVM1 过场和一部 AVM2 资料片。素材不从网络获取。本分支的 swf2es 0.1.66 是待 Windows / WebView2 实机资格确认的生产候选；云端 Chromium 通过不等于正式 promotion。

| 入口 | 时间轴 | 游戏控制 |
| --- | --- | --- |
| 教学关卡第二图 | movie_gk_1_1，214 帧 | 教学提示由 AS2 在正常结束或主动跳过时发布一次 |
| 第三集结点第二图、贫民窟第四图、难民营地第一图 | movie_gk_8_2、9_4、17_1，147、109、156 帧 | 对白和过场分别持有、释放暂停 |
| 地铁站第四图 | movie_gk_11_4，191 帧 | 入场时取原阴影选项，传给剪辑加载事件 |
| 军阀据点第四图进场、军阀前线基地第四图神秘武士死亡 | movie_gk_21_4、22_5，163、143 帧 | 后者保持无 Pause 字段时的隐式暂停 |
| AVP 第三、五、七、十四图，飞船控制舱第六图复用末段 | movie_avp_1_3、1_5、1_7、1_14，171、239、344、210 帧 | 支持空格及底部原按钮，禁止整屏点击跳过 |
| 防御地带第九图 | 电子战过场，102 帧 | 保留原生坐标，1920 × 1080 头信息不额外缩放 |
| 仅登记，未找到现役关卡 XML | movie_gk_24_1，170 帧 | 可用隔离预览，未新增触发点 |
| 军阀据点第四图，军阀据点-将军死亡 | movie_gk_21_5，AVM1，96 帧 | 暂停。首帧自带 128% 和纵向 −20，按 1024 × 576 舞台裁切。底板全幅覆盖，末段淡出 |
| 摇滚公园第五图进场 | movie_gk_15_5，AVM1，169 帧 | 暂停。对白单独管理，先于跳过键处理 |
| 摇滚内战第四图进场、电子战接入设备间第七和八图的通关调用 | 故障转场，AVM1，19 帧 | 前者暂停，后两处按 XML 保持世界输入 |
| 军阀前线基地第三图拾取“资料” | 前线基地过场动画_AS3，AVM2，674 帧 | 影片面板暂停，BGM 按匹配租约恢复 |

## 如何运行

用仓库的本地开发入口。16 部 AVM1 过场不建窗口，不打开面板。现有 WebView2 中独立的 sandbox iframe 只允许脚本，禁止键鼠命中并移出 Tab 顺序。通过独立 MessagePort 交换固定参数和像素，不向子页传通用 Bridge。子页对每份 SWF 匹配 SHA-256 再创建 VM，关闭时移除 iframe。只允许该子页编译本地 VM 代码。收到旧连接、错误场景、错误实例或不在等待中的帧不会推进播放。

AVM1 待机时先初始化独立画布，验证三份固定资源，并在画面之外预备无声故障转场的第一帧。待机期间不推进时间轴、不发游戏事件。首帧回传后可预备一个下一片的空闲子页。故障转场很短，等它退场后再预热。其余资源按需读取。开始播放后由宿主按 30 fps 时钟推进。共享缓冲带顺序号，子页播放前须由父页确认已绑定，并由宿主对当前实例单独授权。旧缓冲、已撤销和重复的开始消息不能复活已结束的播放。启动 650 毫秒仍未收帧且面板空闲、宿主窗口与浏览器控制器均隐藏时，尝试短时唤醒同一控制器。不会显示宿主窗口或切换焦点。结束即恢复闲置隐藏，已打开的新面板按其自身流程管理。上一帧复制结束才请求下一帧，落后时依次执行中间的时间轴动作并合并出图。WebGL 预乘 RGBA 经行翻转和通道变换送入单个 1024 × 576 的 WebView2 共享缓冲。NativeHud 最后绘制过场与跳过提示。即使后来注册新控件，过场也在普通 UI、HUD、对白之上。鼠标与系统面板仍由原宿主管理。暂停时，画面 alpha 大于零的区域拦住下层点击，透明部分仍可点。非暂停故障转场不接收输入。

AS2 负责暂停、对白优先、改键、按键边沿、换场和退场。stage-motion 协议 v2 用场景和播放编号绑定 open、hint 与 cancel。对白活动时撤掉跳过提示并拒绝 AVP 点击。AVP 按钮按原 DefineButton2 的命中区映射，按下与点击必须属于同一次播放。宿主不直接释放暂停。Host 总时限为片长加 5 秒，另有 3.5 秒停滞保护。AS2 接纳前等待 3.5 秒，接纳后按片长加 6.5 秒兜底。首帧前不可用可尝试原壳，已显示后中断不能重播。教学提示不能因取消、超时、换片、换场或重复通知而多发。

电子战接入设备间第四图的 FakeStageClear 操作波次和角色等游戏状态，继续走原 Flash 入口。章节、未登记文件和别名路径同样不进入 stage-motion。

资料单独使用现有 stage-film 面板。真实文件直接来自 Animate 2024 的 AS3 时间轴和嵌入式流音轨。播放器读取根时间轴到达第 674 帧且已停止才自然结束。按互动键、Enter、Esc 或点击按钮可以跳过。子页解码、自动播放或心跳失败会释放面板。没有视频元素或 MP4 回退。

## 美术交接

这版基于美术提供的恢复工程。保留摄像机、遮罩、位图和矢量层。移除了两个旧素材中的 AS2 父级事件调用，保留原 stop，并给文档末帧加 stop。原工程单独导出时没有完整主音轨。沿用历史封装 SWF 的混音，导入独立的流式音轨，放在第 1 帧。原工程指定的 STXinwei 在导出机缺失，当前使用 Animate 默认映射。

后续建议交付可编辑工程和由 Animate 直接发布的 AS3 SWF，30 fps，时间轴包含末帧 stop。需要与关卡通信的事件单独登记。含 DefineVideoStream 或 VideoFrame 的成片、跨域加载、外部接口、写游戏根或改变剧情状态的脚本需要另做评估。该样本没有证明通用 AVM2 兼容性或 AS3 比 AVM1 快。

## 构建和验证

运行包随 flashswf/_swf2es 本地分发。构建使用 npm 精确锁定的 @swf2es/player、@swf2es/codegen、@swf2es/format 0.1.66 和 esbuild 0.25.12。构建前核验全部实际安装的 swf2es 包属于同一版本；混装直接失败。更换 SWF 后检查脚本、帧数、画幅、音轨及导出结果，更新 runner.js 的摘要与各端的结束条件，再重新构建。运行包内 LICENSES.txt 保留上游许可。

runtime-manifest.json 的 schema 2 记录四份运行文件及全部 17 份准入 SWF 的体积、SHA-256 与合计字节数，另记录实际锁文件中的 7 个 swf2es 发行依赖、integrity、许可元数据，以及 9 份生成输入身份。旧锁文件缺失的许可字段写作 null；冻结 LICENSES.txt 原件仍须摘要相符。生成清单同时检查 SWF 与 runner 的准入摘要、预览清册与 runner 的帧数一致。正式发布校验只读清单，无须安装 npm 依赖。新增文件不能靠通配符侥幸进入发行包，须同步 runtime-inputs 和打包白名单。

0.1.66 没有公开导出与 AS3 主混音增益等价的 API，因此暂留 dist/media/sounds.js 的 setMixerMix。这里不是长期 fork：精确版本、构建符号检查、缺失入口负控和真实 AS3 双声道增益回归共同约束它。上游提供可公开导入且维持当前流音轨/左右声道语义的主增益 API 后，移除私有导入并用相同音量测试验证。不能通过重写每条声音的局部 gain 冒充相同主混音语义。

```powershell
Push-Location tools/stage-motion
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
Pop-Location
node tools/stage-motion/verify.mjs
node tools/stage-motion/test-build.cjs
node tools/stage-motion/test-lifecycle.cjs
node tools/test-stage-motion-browser.js
node tools/test-stage-film-browser.js
node tools/test-cutscene-preview-browser.js
node tools/test-server-callback-timeouts.js
powershell.exe -ExecutionPolicy Bypass -File scripts/run-cutscene-tests.ps1 -TimeoutSeconds 1400
powershell.exe -ExecutionPolicy Bypass -File launcher/tests/run_tests.ps1 -Filter "FullyQualifiedName~StageMotion|FullyQualifiedName~StageFilm|FullyQualifiedName~NativeHud"
```

浏览器回归默认使用 launcher/perf 的 Playwright 和本机 Edge。可用 CFN_PLAYWRIGHT_MODULE 指定已安装的 Playwright，CFN_BROWSER_EXECUTABLE 指定审核过的浏览器，CFN_STAGE_RUNTIME_DIR 指定冻结版本的四件运行包来做旧/新对照。CFN_STAGE_SOFTWARE_GL=1 仅为无 GPU 的云端功能资格测试选择 SwiftShader，不代表 Windows GPU 性能。完整逐帧测试会读回并扫描每帧像素；云端可显式设置 CFN_STAGE_TEST_TIMEOUT_MS=120000，默认仍为 30000，仅改变这个测试对整片的墙钟等待，不修改播放器、Host 或 AS2 的生产期限。执行旧/新对照时顺序运行浏览器，避免多个软件 GPU 争用造成不可解释的计时。

故意请求一次缺失的 SWF 验证失败清理。Host 日志中 received 表示收到的帧数，paints 是绘制次数，均不等同于显示器实际呈现。webFocusFrames 仅统计收到帧时的 WebView 焦点状态。test-lifecycle.cjs 对生产 runner 源码注入可控 owner / 异步失败，验证预热 stop、pagehide、renderer 和库加载中关闭、start/destroy 异常；这是所有权测试，不是 Flash 或 GPU 合格证明。显式终止必须回收预热和播放所有者、取消 RAF 和请求，迟到异步结果不能复活播放；不主动 lose_context，也不把 destroy 返回当作物理内存立即下降。

test-visual-diff.cjs 针对阴影测试中出现的跨版本像素签名差异，保存 movie_gk_11_4 的 10 个关键帧、两种阴影参数、每个版本两次重复的原始 RGBA 和 PNG。指定 CFN_STAGE_BASELINE_DIR 为冻结四件包、CFN_STAGE_ARTIFACT_DIR 为仓库外输出目录后运行。该工具只报告差异，不自动授权视觉验收。2026-12-23 的云端 SwiftShader 实测：40 组同版本重复相同，20 组跨版本中 12 组存在 RGB 单通道 ±1 的变化，最多 45/589824 像素，alpha 完全一致；没有把它直接归因为抗锯齿，也没有外推未采样帧逐像素相等。Windows 实机仍核验合成与观感。

隔离测试可在已绑定的 cf7_agent_ 槽位使用 world.act，指定 act 为 preview_cutscene，expectedSlot 为完全匹配的当前槽名，target 限上述 16 个登记名（不含目录及后缀），或 general、rock、glitch、glitch_live。前三个别名分别对应将军、摇滚和暂停故障，最后一个复现不暂停调用。走同一个加载入口，不代替关卡事件。暂停、对白、面板状态、退场后移动和真键盘失焦恢复应分别验收。

## 开发对照预览

刘海屏“动画测试”的 17 份 swf2es 清册从 runner.js 唯一准入表生成，另保留 15 个 Ruffle 专用旧预览条目。手动选择后端后点击同一资产即可对照，不自动换核或重播。swf2es 复用生产 StageSwf、摘要验证、VM 和结束判断；AVM1 由开发面板发送同样的 tick / 可转移帧缓冲，可暂停或前进一帧，显示首帧耗时和当前帧。AS3 保持原 RAF / 流音轨时钟，不提供可能改写音画语义的单帧控制。

Ruffle 保持独立运行，明确禁止 ScriptAccess、片内网络请求和外部导航。其“加载完成”只证明 load 返回，不标作自然结束。切换、关闭、强关和迟到加载都经过独立取消代次；面板不发送剧情完成、奖励、结算或存档写入。预览只能辅助核对画面，仍须通过游戏内 NativeHud 合成、输入、暂停租约与剧情退场验收。

## 固定资产 AOT 实验

生产候选继续使用原本受限子页内的 JIT；overlay.local CSP 和生产 runner.html 均不变。qualify-aot.mjs 仅向显式指定、非生产目录输出隔离实验：逐片校验 17 份 hash，以锁定的 CLI 生成 AVM1 模块及 AS3 的电影、builtin、playerglobal，按当前片选择闭包，使用 importModules 的公开预编译接口。实验子页禁止 JavaScript unsafe-eval / blob，只保留 Wasm 编译授权。

```powershell
# 另需按 tools/swf2es-consumer-qualification/package-lock.json 安装 CLI / hosts。
node tools/stage-motion/qualify-aot.mjs --out "$env:TEMP/cfn526-stage-aot"
$env:CFN_STAGE_RUNTIME_DIR = "$env:TEMP/cfn526-stage-aot"
$env:CFN_STAGE_REPORT = "$env:TEMP/cfn526-stage-aot-report.json"
node tools/stage-motion/test-aot-browser.cjs
Remove-Item Env:CFN_STAGE_RUNTIME_DIR, Env:CFN_STAGE_REPORT
```

测试执行每个逻辑 AVM1 tick，只在稀疏检查点绘制；逐帧透明/预乘 Alpha 验收由完整生产浏览器套件承担。AS3 必须处于可见容器，否则会测到后台 RAF 节流。缺失 AVM1 模块和 AS3 builtin 的负控必须失败，不能静默退回动态 JS 编译。实际请求闭包与编译文件 hash 写入报告。CLI 0.1.66 的 manifest.compiler.version 是占位的 0.0.0，身份必须同时绑定 npm lock、发行 integrity 与 compiler.identity，不能相信这一 version 字段。

AOT 减少 JS 动态编译权限，却增加派生文件、许可/白名单/复建成本，并不消除 VM、解码、GL 初始化、预热或 gl.readPixels。上游 BitmapData 优化也不等于宿主读回优化。没有 Windows 冷/热启动及重复进退场的净收益证据前，本实验不切换生产后端或取消现役预热。

## 本机接续与回退

本机 Agent 先跑以上 AS2 / Host / Edge 命令，再用独立 cf7_agent_ 槽位逐片验证原 XML 入口与 preview_cutscene：阴影开关、透明遮罩/淡出、正常结束、改键/重复键/对白期间跳过、暂停及非暂停故障、换片/换场、首帧前失效与首帧后中断、前后台及关闭恢复输入。资料片须用真实音频设备检验 0 / 31 / 100 音量、左右声道、连续音轨、BGM 对应租约恢复和快速退出无残音。记录 Host/WebView2/显卡/屏幕与音频设备身份及逐项 PASS/FAIL；云端未执行这些物理验收。

失败时退回冻结 main 的 package.json、package-lock.json、build.mjs、runner.js、runner.html 与四件运行产物，恢复其准确摘要后再用当前只读 verify/schema 2 验证发行全集。不得把仅改版本号当作回退。0.1.63 不支持新增 AVM1 预览画布参数，回退后的诊断能力降级须明确；Ruffle 对照仍可用。恢复原运行包不恢复已经被本轮独立修复的打包遗漏。任何版本都不改动 CF7 主 FP20，不自行 promotion。
