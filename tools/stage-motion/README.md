# 关卡过场 #43

关联 #526。主游戏和关卡逻辑仍在 AS2。运行包只处理 16 部登记的 AVM1 过场和一部 AVM2 资料片。素材不从网络获取。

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

电子战接入设备间第四图的 FakeStageClear 操作波次和角色等游戏状态，继续走原 Flash 入口。章节、未登记文件和别名路径同样不进入 stage-motion。“其他 → 工具 → 动画测试”已退役。书架原版仍使用 Ruffle。旧测试列表中的影片不随入口删除。

资料单独使用现有 stage-film 面板。真实文件直接来自 Animate 2024 的 AS3 时间轴和嵌入式流音轨。播放器读取根时间轴到达第 674 帧且已停止才自然结束。按互动键、Enter、Esc 或点击按钮可以跳过。子页解码、自动播放或心跳失败会释放面板。没有视频元素或 MP4 回退。

## 美术交接

这版基于美术提供的恢复工程。保留摄像机、遮罩、位图和矢量层。移除了两个旧素材中的 AS2 父级事件调用，保留原 stop，并给文档末帧加 stop。原工程单独导出时没有完整主音轨。沿用历史封装 SWF 的混音，导入独立的流式音轨，放在第 1 帧。原工程指定的 STXinwei 在导出机缺失，当前使用 Animate 默认映射。

后续建议交付可编辑工程和由 Animate 直接发布的 AS3 SWF，30 fps，时间轴包含末帧 stop。需要与关卡通信的事件单独登记。含 DefineVideoStream 或 VideoFrame 的成片、跨域加载、外部接口、写游戏根或改变剧情状态的脚本需要另做评估。该样本没有证明通用 AVM2 兼容性或 AS3 比 AVM1 快。

## 构建和验证

运行包随 flashswf/_swf2es 本地分发。构建使用 npm 锁定的 @swf2es/player、@swf2es/codegen 0.1.63 和 esbuild 0.25.12。更换 SWF 后检查脚本、帧数、画幅、音轨及导出结果，更新 runner.js 的摘要与各端的结束条件，再重新构建。运行包内 LICENSES.txt 保留上游许可。构建会刷新 runtime-manifest.json，记录四份运行文件及全部 17 部登记影片的体积、SHA-256 与合计字节数。提交前审阅清单差异。

只读校验可直接运行 `node tools/stage-motion/verify.mjs`，无须安装构建依赖。每日 ZIP 在暂存和解压后还会用同一逻辑核对包内实际文件。播放器目录仅允许清单中的四件，影片逐份核对准入摘要、帧数和帧率。此检查不代替下列浏览器播放和游戏内验收。

```powershell
Push-Location tools/stage-motion
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
Pop-Location
node tools/stage-motion/verify.mjs
node tools/test-stage-motion-browser.js
node tools/test-stage-film-browser.js
node tools/test-server-callback-timeouts.js
powershell.exe -ExecutionPolicy Bypass -File scripts/run-cutscene-tests.ps1 -TimeoutSeconds 1400
powershell.exe -ExecutionPolicy Bypass -File launcher/tests/run_tests.ps1 -Filter "FullyQualifiedName~StageMotion|FullyQualifiedName~StageFilm|FullyQualifiedName~NativeHud"
```

浏览器回归需要 launcher/perf 的 Playwright 和本机 Edge。AS2 测试核对 18 个关卡入口、16 部登记影片和独立的 FakeStageClear 路径，逐帧检查透明度、暂停单步和缓冲释放。AS3 测试核对资料影片、自然结束、按键、强关、迟到回调及音轨增益。两套测试使用正式播放器和模拟的宿主桥，不依赖工具菜单。故意请求一次缺失的 SWF 验证失败清理。Host 日志中 received 表示收到的帧数，paints 是绘制次数，均不等同于显示器实际呈现。webFocusFrames 仅统计收到帧时的 WebView 焦点状态。

隔离测试可在已绑定的 cf7_agent_ 槽位使用 world.act，指定 act 为 preview_cutscene，expectedSlot 为完全匹配的当前槽名，target 限上述 16 个登记名（不含目录及后缀），或 general、rock、glitch、glitch_live。前三个别名分别对应将军、摇滚和暂停故障，最后一个复现不暂停调用。走同一个加载入口，不代替关卡事件。暂停、对白、面板状态、退场后移动和真键盘失焦恢复应分别验收。
