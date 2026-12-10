# CFN-433-PRO 云端施工回执与本机接班

日期：2026-12-10（Asia/Shanghai）。工单：[#433 / CFN-433-PRO](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/433#issuecomment-7585398483)。

冻结基线：`674ea5d7213d72da167f55bb6ee930c4975fe793`。收口时远端 main 仍为该提交。
候选源码、测试和证据随本目录所在候选分支提交交付；最终精确 SHA 见 issue 施工回执。
本次完成云端候选施工与可执行回归，尚未完成 Windows 设备、真实 DLL、CS6 / AVM1 或标准入口验收。
未改正式 runtime、SWF、真实存档、音频素材或游戏配表，未合并 main、发布或关单。

## 1. 关键裁决与生产改动

### 目录恢复

`MusicCatalog` 两条复用路径共用稳定证据白名单：探针缓存和增量候选继承均不复用
NotReady、Throttled、InternalError、IoError、AbiMismatch、原生 Missing、超时、不稳定输入，
空任务/空结果/异常归入的 probe_unavailable 同样在下一合法触发时重探。
成功兼容性、确定性容器/codec 不兼容及 malformed/truncated 保留缓存；缺文件仍由新鲜 stat 拒绝。
文件指纹、能力摘要、每轮预算与原有触发方式保留，没有新增轮询重试。

普通目录刷新仅推进目录 revision / qualification admission，不撤销 Audio Ready，
不重建 native epoch。删除 ReadyBarrierChangedV2 与 BeginCatalogRefreshRebuild 这条耦合链。
真正设备恢复和初始启动仍先完成目录资格、再由 coordinator 发布 Ready；binder 跟随已存在的最新刷新任务，
拒绝让被覆盖的轮次、迟到探针或旧运行 tuple 覆盖现行结果。正常 BGM 不因普通目录刷新重新起播。

探针结果保留原生 Category、MessageKey 和 session / ready / device tuple，
日志同时保留 revision、文件身份、能力摘要与映射结果，便于本机对照报障现场。

### 自然曲终与 AS2 续播

权威信号来自 miniaudio 的 `ma_sound_at_end()`。coordinator 复用既有 **200ms** owner poll，
只对尚未完成、未暂停、非循环 BGM 增加观察；没有新增线程或 timer。
每次实际播放请求只产生一次自然结束事件；暂停、手动停止、切歌、定位到末尾、设备故障不能伪造自然结束。
已结束音源不在设备恢复时重放。极短曲目、定位/恢复后的极短余量以及浮点时长反算少一帧都有反例测试。
同步命令观察不提前发送曲终，保证 `started` 先于对应 `jukeboxTrackEnd`。

Host 发送方属于进程生命周期，关闭面板仍生效。通知包含已确认 requestId 与当前完整音频 tuple。
AS2 严格验证六个字段、请求身份、当前 Ready tuple、来源和 pending 状态，消费后立即撤销凭据，
重复/迟到通知不能跳过下一首。跨设备代次保留同 session 的请求来源凭据，跨 session 切断旧凭据。
这个凭据不用于重发旧播放请求或宣称恢复后已经在播。

`albumLoop` 使用当次 `bgmList` 资格筛选下一首；共享 `_albumIndex` 保留完整元数据供场景和
`base1-random` 使用。全灰回默认、playOnce 回默认、单首可播重选新请求、singleLoop 均已覆盖。
同 URL 来源交接、pending 同 URL 被新意图覆盖、循环模式变更、恢复期间变更模式、迟到 started 回执均收敛到现行意图。
恢复 Ready 后只应用必要的新 set_loop 控制，不重放旧 play。

`ServerManager` 的奖励 pending 白名单仅增加音频曲终命令；退出封口和其他命令边界保留。
没有改动输入、暂停、奖励确认或持久写权威。

### 面板

删除 Host 的第二份 `_bgmPaused` 镜像，面板使用 coordinator 的已接受暂停状态。
每次重开在首份 Host 状态前门控暂停按钮，鼠标与键盘都不发错误 pause；首份 paused=true 后一次有效点击即 resume。
补齐真实失败原因和成功原因文案，保留原始 `data-reason`。
缩放定位交给 `scrollIntoView`，跨一次绘制后只做一次有界校正，避开 content-visibility 首次行高变化。
既有进度和波形路径保留，普通 meter 仍按原范围钳位。

## 2. ABI 与本机候选闭包

| 项目 | 现行候选合同 |
|---|---|
| SourceSnapshot 旧前缀 | 原 256 字节字段与偏移保持 |
| 新尾部 | offset 256: endStateKnown；offset 260: atEnd；各为 bool32 |
| 完整大小 | 264 字节 |
| 版本 | ABI 2.0、wire revision 2 保持 |
| 旧 Host + 新 DLL | 256 字节 caller 可调用，仅写已声明的前缀，不越界 |
| 新 Host + 旧 DLL | 零尾部表示没有 EOF 证据；不推断自然曲终 |
| 新行为所需候选 | Core、重新构建的 miniaudio.dll、asLoader 三包、Web 同批对接 |

这里的前缀兼容不等于旧 H1 / runtime receipt 已认证新行为。
需要本机编译新的 DLL 并执行 runtime contract 和真实设备验收；本次只改候选源码。

## 3. 实际执行证据

环境：Linux，.NET SDK 10.0.300 / runtime 10.0.8，Node 24.22.3；
浏览器 Chromium 158.0.8127.0，使用真实浏览器加载生产 Web 模块与 Mock Host harness。

| 范围 | 冻结原生产源码 | 最终候选 | 证据 |
|---|---:|---:|---|
| 目录新增核心用例 | 19 项，12 失败 / 7 通过 | 纳入 256 项全绿 | raw/host/catalog-red-final.log |
| 自然曲终用例 | 16 项，7 失败 / 9 通过 | 纳入 256 项全绿 | raw/host/playback-red-final.log |
| 全部可移植 Host 回归 | — | **256/256** | raw/host/portable-green-final.log |
| AS2 生产方法体 oracle | 20 项，15 失败 / 5 通过 | **20/20** | raw/as2/source-red.log、source-green.log |
| 实际 AS2 新测试方法的 source-body 执行 | 29 项，18 失败 / 11 通过 | **29/29** | 同上；不是 AVM1 trace |
| C ABI 合同 | — | **57 assertions** | raw/native-abi-linux.log |
| Windows 主项目 Release 交叉编译 | — | **0 errors / 48 warnings** | raw/host/windows-main-build.log |
| 完整 Windows 测试项目交叉编译 | — | **0 errors**；警告保留在日志 | raw/host/windows-target-build-final.log |
| Web 原 30 例，1920×1080 | **29/30** | — | raw/web/baseline-1920.json |
| 原面板 + 前 6 条新增 Web 例 | **29/36** | — | raw/web/red-1920.json |
| 首包前暂停门控新增例 | **0/1**，三个输入发出三条错误命令 | 通过 | raw/web/red-first-sample.json |
| 最终 Web，1024 / 1366 / 1920 | — | 各 **36/37**；新增 7 项全部通过 | raw/web/final-*.json |

目录反证显式导入冻结提交的整套生产文件，测试只为旧 ScheduleRefresh 四参数签名保留反射适配；
播放反证同样编译真实旧生产源码，没有给旧实现补行为。负例在旧实现上可能通过，不能单独作为修复证据。

Web 唯一最终失败是 `no-settings-scroll`：Linux 字体下 scrollHeight=352、clientHeight=348，
1920 同视口已取得修前/修后直接对照。另两视口未额外跑旧 30 例，不虚构其独立修前证据。
未改相关 CSS 或放宽断言。首轮 1366 定位偏移 51.187px 的失败也保留，最终跨绘制校正后通过。
最终三份报告 failedRequests、brokenImages、pageErrors 全空；控制台仍有基线既有 Icons loader 诊断。

### 其他门禁及未完成项

- decoder lock、native build input、qualification source dependency 生成检查通过。
- qualification observer 26、materializer 8、operator 12、assembler 6、dependency generator 5 项通过。
- qualification runner 前 22 项通过，进入 Windows real-process 段时因 Linux 没有 SystemRoot 而停止；整套不计通过。
- P7 contract CLI 和 contract.test 在冻结 HEAD 都复现失败：前者是历史 .gitattributes 与 proposal 差异，后者是 zero.wav 的旧 codec 断言与现行 sniffer 不一致。34 个 frozen 路径逐一比较，本次没有修改其中任何文件。详情见 raw/gates 的原始日志和比较 JSON。
- shipped inventory 三项依赖未跟踪的 sounds/恢复_音效-武器/DOMDocument.xml 与恢复库资产，云端不具备，未以伪造资产或豁免通过。
- doc-only 门禁保留 workbench-ui-system.md 原有四项可读性错误，该文件与冻结 HEAD 字节一致；本次 architecture 新段造成的长度问题已修。doc-only 本身也不等价全量文档门禁。
- 现役 qualification 依赖 manifest 由官方生成器重算，补入新 AS2 测试、oracle 与其直接源码解析依赖，修正已有陈旧绑定；没有改历史 H1、部署身份、SWF 或验收收据。

## 4. 云端复跑命令

在仓库根使用锁定 SDK；portable 源码链接与完整基线反证命令见
`launcher/tests/Audio.Portable/README.md`。平台替身仅涉及日志、PerfTrace 和 WinForms timer，业务调用真实生产文件。

```sh
dotnet restore launcher/tests/Audio.Portable/Audio.Portable.csproj --locked-mode
dotnet test launcher/tests/Audio.Portable/Audio.Portable.csproj -c Release --no-restore
node tools/test-jukebox-lifecycle.js
dotnet restore launcher/tests/Launcher.Tests.csproj -p:EnableWindowsTargeting=true --locked-mode
dotnet build launcher/tests/Launcher.Tests.csproj -c Release --no-restore -p:EnableWindowsTargeting=true
dotnet build launcher/CRAZYFLASHER7MercenaryEmpire.csproj -c Release --no-restore -p:EnableWindowsTargeting=true -p:CF7TestSeams=false
cc -std=c11 -DMINIAUDIO_IMPLEMENTATION launcher/native/tests/audio_bridge_v2_contract.c -o /tmp/cfn433-abi -lm -lpthread -ldl
/tmp/cfn433-abi
CF7_CHROMIUM_PATH=/tmp/chromium NODE_PATH=/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules \
  node tools/run-jukebox-harness.js --browser chromium --viewport 1920x1080
node tools/audio-v2/update-qualification-dependencies.js --check
```

Chromium 路径是本轮云端环境路径；换机请指定该机已安装浏览器，Windows 可用 runner 原有 Edge 默认入口。
其余门禁的实际命令、失败分类与 baseline 对照见 raw/gates。

## 5. 本地 Agent 接班顺序

1. 取回候选精确 SHA，在最新 main 上审阅/集成，先检查相关文件是否又有并行等价改动。
   使用隔离测试槽，保持真实存档和当前正式 runtime；不要把本报告当成发布授权。
2. 采集原报障实例的构建 identity、Core / DLL / asLoader 路径与 hash、目录 url/availability/reason，
   以及原生 Category/MessageKey/session/ready/device tuple。截图本身不能锁定设备失败类别；本单修复的是可复现的缓存与生命周期缺陷。
3. Windows 运行 `launcher/tests/run_tests.ps1` 完整串行套件，不能用 Linux portable 或交叉编译代替。
4. 按仓库受控候选构建流程生成新的 Core 与 miniaudio.dll。在正确 MSVC x64 环境运行
   `launcher/native/build-audio-v2.ps1 -SourceDirectory <候选native源目录> -OutputDirectory <新建候选输出目录>`，
   再运行 `launcher/native/tests/run_audio_bridge_v2_contract.ps1` 和
   `launcher/native/tests/run_audio_bridge_v2_runtime_contract.ps1 -DllPath <候选DLL绝对路径>`。
   核对 256 字节 canary、264 字节尾部能力、暂停非 EOF、短 WAV 自然 EOF、stop 非 EOF；保留原有大 M4A 合同。
5. 运行 `scripts/run-audio-v2-tests.ps1`，取得本轮真实 CS6 Compiler 0/0 与
   AudioBridgeV2Test **212/212**、JukeboxLifecycleTest **29/29** 的 AVM1 trace。
   通过仓内 `scripts/publish-asloader-modules.ps1` 成套编译/同步三个 asLoader 产物，不用 marker 代替编译/行为证据。
6. 在同一身份候选闭包执行下表实机矩阵。完成专项资格与源码 ahead 对接后，正式晋升、标准入口复验和关单仍按原权限办理。

| 实机用例 | 验收重点 |
|---|---|
| 灰歌恢复 + 正常 BGM 在播 | 同文件/摘要不变可重探恢复；普通刷新不 rebuild native、不跳进度/打断 BGM |
| 实际切换/拔插音频设备 | 真实恢复先资格后 Ready，旧 tuple/迟到探针不回写，已结束曲目不复活 |
| 关面板等待自然结束 | 每次实际请求仅续播一次；面板关着也有 Host→AS2 通知 |
| 三模式 + 部分灰/全灰 | albumLoop 只选当前可播，单首可重播，全灰回默认，playOnce 回默认，singleLoop 不错误跳曲 |
| 暂停/seek/stop/切歌 | 均不冒充曲终；定位到尾部不跳歌，真实播放到尾部可继续 |
| 同 URL 来源交接 | 默认曲与点歌曲同 URL、pending 同 URL、改循环后停止点歌都恢复正确来源/loop |
| 恢复窗口内改播放模式 | Ready 后应用现行模式；新 session 不复用旧凭据；迟到 started 不覆盖新模式 |
| 暂停关窗重开/首包前点击 | 首包前不发错命令，收到暂停事实后一次有效点击 resume；进度/波形正常 |
| 缩放、低特效、Windows 字体 | 1024/1366/1920 定位可见且正确；低特效仍更新进度；复核 Linux 4px 设置区差异 |
| 既有场景调用 | 基地 base1-random、场景/关卡压制与默认恢复保持；不把共享专辑元数据裁成点歌机可播集合 |

## 6. 文件与证据完整性

`source-files.json` 列出全部候选源码/测试/合同变更及工作树字节 SHA-256。
`raw/` 保留最终绿测、基线红测、关键审查反例和未通过门禁的原始输出；不包含 SDK、浏览器包、构建 DLL 或整套音频资产。
目录层、播放层、Web 层和交付/测试入口分别形成可独立审阅的提交；提交信息引用 `Refs #433`。
