# 闪客快打系列书籍与合集原版接入

**状态：2026-10-05 已按双独立 builder 正式 promotion 并通过远端部署 Audit。** 本文负责章节目录、原版内容许可和隔离播放器；重制旅程、奖励及存档权威仍归[书架玩家上下文合同](bookshelf-player-context.md)。专项通过不证明正式 Steam 入口、完整战斗或玩家体验验收。

**2026-12-23 / #526 候选增量：Ruffle 仍为默认；增加明确 opt-in 的 CF1 swf2es 0.1.66 AOT 后端。候选未合并、未 promotion，商业 CF2–6 的 swf2es 生产接线为 NO-GO。** 下文历史发布记录不为此候选背书，逐变体状态见新增的 CFN-526 章节。

## 一册六章

作者目录在 [catalog.json](../data/books/catalog.json)，通过 [阅读导入器](../tools/import-bookshelf-library.py) 生成 Web 阅读目录与 manifest。系列阅读 ID 为 `crazy-flasher`，标题《闪客快打》，章节 `cf1` 至 `cf6`。第 1 章名为修理大学，其重制入口仍提交 `play / repair-campus`；AS2 的运行、奖励、存档身份没有改名。

catalog 同时承载 2D 深钛黑铁书架的呈现资产引用：非可玩书记 `spine`（书脊图），可玩书记 `boxArt`（合集盒面），章节记 `cover`（碟面图），全部走 safeAsset 白名单校验并指向 `launcher/web/assets/bookshelf/shelf/textures/` 闭包（`node tools/test-bookshelf-shelf.js` 复核 2D 贴图闭包并确认旧 3D 运行时代码与 GLB 已退役；`tools/bookshelf-v4/`、`tools/bookshelf-graybox/`、`tools/bookshelf-shelf-extract/` 离线源目录保留于 `tools/`）。书脊与原版封面保留历史提取溯源，合集盒面与 CF1–CF6 碟面采用重制的 2D 黑铁终端矢量/光栅贴图；CF2–6 商业资产不导出。

| 章节 | 原版来源 | 重制入口 |
|---|---|---|
| 1 修理大学 | 已导入且校验完整性的原版 SWF，中文 | 既有修理大学七图历险 |
| 2–6 | 本机正版闪客快打合集的中、英文 projector 内部 SWF | 尚未制作，按钮不可提交 |

原版不创建 `bookrun_`、不写 CF7 SOL/JSON、不提交 CF7 奖励或 SP。第 1 章重制详情按领域规则显示首次通关或刷新个人纪录 45 SP、其他成功通关 5 SP、失败或离开无奖励，以及包含暂停、商店、过场的总计时。调试局的奖励禁用仍由领域规则裁决；界面文案不承担奖励权威。

## 内容许可和本地文件边界

[SteamCollectionAccess](../launcher/src/Config/SteamCollectionAccess.cs) 的来源选择复用 [SteamOwnershipCheck.IsDevRepository](../launcher/src/Config/SteamOwnershipCheck.cs) 的既有 Git 开发仓库判定，不新增 Web 开关，也不放宽该判定。开发仓库使用独立的本地内容读取器；普通发行环境使用共享的进程 Steam 客户端。成功初始化后不再重复初始化，不切换 CF7 的 AppID `2402310`、不写 `steam_appid.txt`，不加载或运行合集 EXE。

普通发行环境的合集 AppID 为 `1540150`。必须同时取得当前已登录用户、`BIsSubscribedApp` 的所有权、`BIsAppInstalled` 的安装状态和 `GetAppInstallDir` 的路径；目录存在、Steam 安装清单或旧 `SteamID.txt` 都不是所有权证明。无法读取 SDK、无法连接 Steam、未拥有、未安装分别返回可重试状态；这些失败不会回退到开发豁免。

按维护者要求，合法 Git 开发仓库沿用本体现有豁免，无需启动 Steam。[DevelopmentCollectionAccess](../launcher/src/Config/DevelopmentCollectionAccess.cs) 从同一游戏库的 `CrazyFlasherSeries` 目录、Steam 注册表安装位置和有大小、条目上限的 `libraryfolders.vdf` 定位本机已安装合集。文件位置仅用于开发资源发现，不作为所有权证明；不扫描任意磁盘，不读取旧身份文件。没有本机内容时返回 `development_content_missing`，界面明确提示安装合集。开发来源没有 Steam 用户、persona 或 DLC，所有 SWF 完整性检查仍执行。

[BookshelfOriginalContent](../launcher/src/Tasks/BookshelfOriginalContent.cs) 仅接受章节和语言，文件名在 Host 内形成固定集合 `exes/crazyflasher{2..6}-{cn|en}_secure.exe`。拒绝任意路径、未知组合、额外字段和越界 JSON 整数。路径组件不允许 reparse point；文件以只读、不共享写入或删除的方式打开。检查 projector 大小上限、`MZ`、末尾 `0xFA123456` 与 payload 长度，计算 SWF 范围，验证 FWS 版本、声明长度及已核对 SHA-256。当前支持 11 个 SWF 变体：CF1 中文和 CF2–6 中英文。Steam 更新导致字节变化时明确拒绝并提示等待兼容更新，不能静默加载未经核对的新文件。

商业 SWF 不导入、复制或打包进仓库；只有一次播放器租约的内存字节。资源请求仍核对来源模式、存储命名空间和安装位置；Steam 模式另核对当前账号、合集许可和安装状态。兼容资源 `SteamID.txt` 仅在 Steam 模式下于受控资源来源内临时合成，内容来自当前已认证的 Steam 用户与 persona；`myDLC` 按 DLC `2917650` 的真实 `BIsDlcInstalled` 值生成 0 或 1，采用 UTF-16LE BOM。开发模式不提供此资源，不伪造身份或 DLC。不会读取、修改或复用安装目录中的旧身份文件，不记录 Steam 用户身份到日志。

## 协议、隔离与生命周期

原版使用独立的 [bookshelf-original.v1 合同](../launcher/contracts/bookshelf-original.v1.json)。Web `panel=bookshelf`、`domain=bookshelf-original` 只允许 `prepare` 和 `release`，均为无 CF7 持久写的内容操作；既有 `bookshelf` 的 AS2 snapshot/commit/query 合同保持独立。

只有 `https://overlay.local/overlay.html`、当前 Host 书架实例，以及 AS2 已确认的 exact token / editing 快照可以准备内容；快照必须成功、允许上下文操作、没有运行中或待处理的旅程、没有未解决写入。关闭、断连、失败读取、开始 CF7 写操作和 dispose 撤销准入。旧实例或迟到的提取结果不能建立新租约；旧 release 只能释放自己对应的 session，不能关闭后来的播放器。

原版 iframe 由 [BookshelfOriginal](../launcher/web/modules/bookshelf-original.js) 控制，固定来源 `https://cf7-originals.local`，使用 `allow-scripts allow-same-origin` sandbox 以保留自身存储。该来源与 Overlay 不同；不授予 popup、下载、表单或顶层导航，没有 Frame Host 消息桥或原生对象。父子消息核对 exact window、origin、channel 和 session，只处理播放状态、暂停/继续、返回及退场确认。泛用 Host 消息入口拒绝原版来源；原作不能提交 CF7 档案、奖励或其他 task。

[原生资源 handler](../launcher/src/Guardian/BookshelfOriginalWebResources.cs) 只公开当前文档、player.js、固定 Ruffle JS/WASM、当前 session 的 manifest/movie，以及身份兼容资源；#526 候选仅为 CF1 增加固定五文件 AOT 白名单。无磁盘目录映射、无通用文件服务、无 source map 或 SWF 下载按钮。所有资源 `no-store`。CSP 拒绝外部网络、子 frame、object、form 和外部脚本；不能把 Ruffle 的 `allowNetworking` 当作网络封锁证明。原生 frame 导航额外限定当前播放器文档。

原生 filter 使用带 `CoreWebView2WebResourceRequestSourceKinds.Document` 的三参数重载，才能收到 iframe 的 script/fetch/WASM 子资源；两参数版本只能看到由父文档发起的 iframe 文档请求。依据 [Microsoft WebView2 frames 文档](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/frames)，该接线已纳入真实 WebView2 专项。

返回、改章、关面板、rebind 和重载都会销毁旧 iframe、计时器和事件监听，并释放旧内容租约。候选先向旧实例发送 dispose，等待 exact disposed 回包后才准备下一实例，避免新存储 writer 抢占旧实例的退出写入；1 秒无回包只作强制移除与租约回收，并明确显示最近进度未确认，不构成保存成功。异步授权回来时若页面已离开，只释放租约，不挂载、不抢焦点。原版保留游戏自定义右键菜单；Ruffle 设备字体仍用 `deviceFontRenderer=canvas`，比例仍为 `showAll / forceScale / letterbox`。外部书架沿用既有 1024×576 PanelScale。

## 修理大学重制版漫画

重制版的序章和终战漫画使用 `book-comic` Web 面板，内容真源是 `data/books/repair-campus-comic.json`，由 `node tools/build-book-comic-content.js` 生成播放器目录。批准图片及摘要位于 `launcher/web/assets/book-comic/`。页面按 1024×576 逻辑画布经 PanelScale 整体等比缩放、居中留边；画面、字幕和控制栏保持固定位置。样式从生产 `panels.css` 导入，JS-only LazyLoader 不加载 CSS。

书架 `play` 只启动一次前往战斗帧的转场。旧世界销毁、原角色保存屏障确认和临时角色接纳后，BookshelfPanelService 在这一次遮幕内授予同步且不可复用的首图准备权限。普通入场及其他槽位不能借用该权限。临时角色保存未确认时保持加载失败页；明确重试只准备已接纳的角色，明确返回仍须先确认保存屏障。常驻换档和返回原角色沿用原有房间路线。

章节回调等 `SceneTransitionReleased` 所代表的真实撤幕后，才申请漫画或对白的暂停。排队期间绑定槽位、运行对象和独立世界身份，换图或换档后丢弃旧回调。Host 在当前漫画面板实例存活期间隐藏下层加载窗口，并禁止旧转场重新置顶或夺回焦点。竞速从首次演出交接开始，只累计未暂停时间；暂停漫画、整页阅读和局内对白均不增加竞速用时。

退出漫画时，AS2 先退休本次漫画暂停并交给后续对白；Host 必须等同一漫画实例的 Web/native 界面关闭成功，再走标准 `webPanelUnpause` 释放通用面板暂停。迟到、被替换或未执行的关闭不得释放后续面板的暂停，也不能直接写全局暂停为 false。整页文字和放大画面的滚动区使用漫画配色的细滚动条，保留滚轮、键盘聚焦与滚动操作。

漫画接入与入场优化已随 2026-10-06 发布列车正式部署，详见[修理大学漫画与战斗流程发布回执](evidence/repair-campus-comic-combat-release-2026-10-06.json)。本轮双独立构建、完整发布策略、安装校验及推送后 Audit 通过；实际游玩及重启后存档、SP 和战绩保留仍由人类验收。下面既有合集原版发布记录保留其原范围。

## 原版存档

CF1 保留原有从头进入的行为。CF3–6 的 SharedObject 由原作自身读写；它们与 CF7 永久档和肉鸽临时档无关联。合集原版文档使用稳定的当前账号摘要 / 章节 / 语言路径；`data + swfFileName` 使用固定 `cfN-lang.swf`，临时 session URL 只供内容和兼容资源请求。

实际 Ruffle 存储键形如 `cf7-originals.local/player/<account-sha256>/cf4-cn/cf4-cn.swf/crazyflasher4_save`。session GUID 不进入键。中英文和 Steam 账号分别隔离。开发模式改用带独立版本前缀的规范仓库路径摘要，重启后保持稳定，不同开发仓库及 Steam 账号存档互不混用。不自动迁移原 Adobe projector 的 SOL，也不复制别的用户的原版存档。摘要仅用于命名空间，不作为许可证明。

## CFN-526 双后端候选与逐章裁决

冻结基线是 `2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`。`prepare/release` 的 payload、Steam/DLC 判定和资源身份仍由原 Host 合同负责；选择后端仅在 Host 已签发的稳定文档 URL fragment 后追加 `/swf2es`，既不新增 Web 授权字段，也不改变内容来源。生产默认始终为 Ruffle，切换失败不会静默改用另一个后端。

候选包位于 [tools/bookshelf-original-runtime](../tools/bookshelf-original-runtime/README.md)，与过场构建包独立，精确锁定 swf2es 0.1.66。公开 CF1 的 195 个 action block 在构建期生成一个约 99 KB 的静态 ES module；整个五文件闭包约 3.58 MB。`backend.js`、`codegen.wasm`、`cf1-cn.mjs`、`manifest.json`、`LICENSES.txt` 是唯一新增资源，未加入商业派生模块。AOT cache 只接纳当前 CF1 的确定 module key；缺失或身份不符立即失败。原版 origin 与主 Overlay CSP 均未放宽，没有 `unsafe-eval`，也没有独立 JIT 域；CF2–6 因缺乏本机授权路径、语义及成本证据，保持明确 NO-GO。

支持指**既有内容消费者**，可选指**试验入口存在**，两者均不等于玩家资格。[机器矩阵](../tools/bookshelf-original-runtime/qualification-matrix.json) 保存全部 11 个原 Host SHA-256 身份；以下 Windows 状态均为本轮云端未执行。

| 变体 | Ruffle | swf2es 生产候选 | 本轮证据与缺口 |
|---|---|---|---|
| CF1 中文 | 现役默认，云端生产 wrapper 对照通过 | 可选，公开 AOT，CONDITIONAL | 已进教程并实际移动；真实 VM 输入/退场负控通过。完整战斗、结局、听感、Windows 物理输入未认证 |
| CF2 中文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 商业资产只允许本机；中文语义、输入、音频与兼容资源未验 |
| CF2 英文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 英文必须独立认证，不能由中文版代签 |
| CF3 中文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 实际游戏 SharedObject、重启续玩与战斗未验 |
| CF3 英文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 存储及语言命名空间独立；实际续玩未验 |
| CF4 中文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 继承历史 Ruffle 档；候选无转换、无自动迁移 |
| CF4 英文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 实际菜单、存储、音频与输入未验 |
| CF5 中文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 设备字体、文本编辑、右键菜单与存储为本机重点 |
| CF5 英文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 需独立原作交互与存档重启证据 |
| CF6 中文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 优先私有 AOT 成本/压力评估；不代表 CF7 多库语义 |
| CF6 英文 | 现役支持；本轮未实播 | 显式拒绝，NO-GO | 独立语言/hash/DLC/账号验收，未有生产候选资格 |

### 存储、输入及音频所有权

swf2es 使用显式同步 provider，键前缀为 `cf7.original.swf2es.v1:<稳定文档路径>:`；账号摘要、章节与语言均继承 Host 签发的稳定路径，临时 session 只用于 writer 所有权标记。Ruffle 原键不读取、不转换、不覆盖。新 writer 接管后，旧实例的 get/set/remove 及迟到写入拒绝；旧 close 不得删除新 writer 的标记。单条写入上限 2 MiB，get 区分缺项与空字节；set/remove 均同步读回核对。权限、quota、损坏编码、同步写入拒绝都会锁存失败，之后继续拒绝写入，没有 RAM fallback。

锁存是必要适配：真实 0.1.66 `SharedObject.getLocal` 会吞首次读取异常并创建空对象，之后可能把成功写入视为 flush 成功；空对象的 flush 甚至可以不调用 provider 而直接返回 true。候选以自身失败状态停止实例，不用任何一次 flush=true 清除错误。正常退场先尝试原 VM 的同步保存，再关闭 provider；权限撤销先关闭 provider，拒绝后续写入。浏览器 `setItem` 和同步读回只证明浏览器接受；合成 profile 的进程关闭/重启读回也不等于断电耐久性或商业原作存档资格。

键盘、鼠标、文本输入共同归属于原版 stage。暂停解除输入绑定并释放实际 VM 按键与鼠标按钮；退场在 `destroy()` 前额外调用公开 `Avm1.releaseKeys()`。独立反例证明 `Player.setActive(false)` 延迟到 microtask，紧接 destroy 会跳过它，不能拿该调用本身当释放证据。加载期间的失焦先记录 desired pause，加载完成也不得先报 playing 或抢焦点；未准备完的实例同样进入 teardown Promise，资源关闭尚未收口时不发 disposed 回包。

音频只拥有该 iframe 内的 AudioContext，不新增 CF7 BGM lease、不改上游混音/解码。暂停阻止迟到 resume，暂停后新建的 context 立即 suspend；退出等待每个 close 的成功/拒绝，包括上游已发起并吞掉拒绝的 close。任一解绑或关闭异常不会跳过其他 owner。渲染器使用显式传入的 canvas，未调用强制 GC 或强制 loseContext；本轮只证明定向生命周期，不作 Windows 进程长期内存稳定性承诺。

### 可执行本地接续与真实 Host 验收

在 Windows/.NET 10/已安装固定 WebView2 的机器，先更新到候选提交；保留普通运行时和 Ruffle 回退。以下入口不会发布、写回正式 runtime 或自动启动 CF7 玩家档：

```powershell
powershell -File tools/bookshelf-original-runtime/run-windows-qualification.ps1 `
  -EvidenceRoot D:\CF7Qualification\R3-new-run `
  -BrowserPath 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'

# 仅在本机已合法安装合集时：两个路径都在仓库及安装目录外。
powershell -File tools/bookshelf-original-runtime/run-windows-qualification.ps1 `
  -EvidenceRoot D:\CF7Qualification\R3-private-new-run `
  -CollectionRoot 'D:\SteamLibrary\steamapps\common\CrazyFlasherSeries' `
  -AcknowledgeLocalLicense
```

该入口真实运行 production `BookshelfOriginalContent` / native WebView2 resource handler，并遍历选中的章节/语言/后端。CF2–6 的 swf2es **预期结果为 `backend_unqualified`**，此拒绝通过只证明边界。测试使用独立 profile 和 fixture panel admission；它不代签普通 Steam 启动链、AS2 exact token 或完整玩家旅程。报告写 `windows-matrix.json` 与逐项 native JSON，失败或 skipped 都不能算 PASS。全部商业模块及 profile 留在本机，不自动上传。

仅做私有编译与成本评估可运行：

```powershell
node tools/bookshelf-original-runtime/private-aot.mjs --variant=all `
  --collection-root='D:\SteamLibrary\steamapps\common\CrazyFlasherSeries' `
  --out='D:\CF7Qualification\private-aot' --ack-local-license
```

工具只读取固定 11 个 allowlist 变体，校验 projector/FWS/hash，不运行 EXE，不落盘 SWF，不改变安装文件；商业变体仅在 Windows 显式 opt-in 后执行。输出包含私有商业派生代码，必须留在指定本机私有目录。其结果仅是 compile/cost assessment；未接入生产私有缓存、未授予 Steam 许可，也不能据此把某章改为支持。报告记录实际安装包版本、lock integrity/hash、codegen JS/WASM hash 与输入身份。没有 JIT 评估结果时不放宽 CSP。

随后由本地 Agent 在**根 R6 接续入口已核验的真实候选 Host**完成以下步骤，逐项记录 PASS/FAIL/BLOCKED；没有合法测试槽、隔离用户数据目录或正式形态 Steam 候选时，保留 BLOCKED，不能用 fixture 或开发豁免替代：

1. 使用显式批准的专用测试槽与隔离原版 WebView2 用户数据环境；普通 CF7 槽位与已有 Ruffle 原版档不作测试夹具。从正常书架「历险 → 原版」进入，验证 AS2 上下文允许后才 prepare；开始旅程、角色切换或关闭面板应撤销旧授权，旧 session 回包不复活实例。
2. CF1 先以默认 Ruffle，再显式选择 swf2es：看完/跳过片头，进入教程并移动，完成至少一场真实战斗，验证 E/R、方向组合、死亡/结束、暂停/继续、Esc 返回与重新载入。按住方向/E/鼠标时 Alt-Tab、关闭、快速换章；返回后必须没有残留键、抢焦点或继续发声。标题、片头、教程单段通过仍不能填完整玩家资格。
3. 合集 10 个变体分别用默认 Ruffle 实玩，核对中英文字体、菜单/文本编辑/IME、右键命令、音频、自然退出、实际原作进度保存及重启续玩。swf2es 选项必须明确拒绝；切回 Ruffle 后原件仍在。不调用私有 AOT 模块绕开该拒绝。
4. 真实非 Git 发行形态、合法 Steam 上下文中，分别验证拥有并安装、未拥有、未安装、Steam/SDK 不可用。对应结果应为正常读取或 `not_owned` / `not_installed` / `steam_unavailable` / `sdk_unavailable`，失败不能回退开发路径。若当前仅有 Git 开发候选，此项记录 BLOCKED；开发模式即使能读安装目录也不算 Steam 验收。
5. 在原版打开时切换 Steam 账号或撤销上下文：后续资源/lease recheck 应失败并停机；重新载入必须重新准入，不能复用旧账号命名空间。对 DLC 2917650 的真实安装/未安装状态分别验证兼容行为；只记录真/假及结果，不导出 SteamID/persona/兼容资源内容。开发豁免不得伪造 SteamID 或 myDLC。
6. 使用独立合成 profile 执行 quota/权限/读失败/销毁迟到回调与浏览器重启；Windows 浏览器崩溃、整进程退出、断电级耐久性分别列结果，不能由云端正常重启代签。真实原作进度需独立授权的测试账号/profile，不迁移或覆盖用户原件。
7. 按根 R6 的无观测对照及进程树采样入口，进行冷/热与多次进入退出，记录逻辑推进、呈现、音频、回读、private bytes 的高水位/趋势；不使用 FPS 上限或强制回收得出净收益。全部完成后仍仅交候选证据，不合并、不发布、不启动 #497 第二期。

## 验证入口与边界

- `python tools/import-bookshelf-library.py --check`：阅读派生目录与资产闭包。
- `node tools/test-bookshelf-runtime.js`：目录、六章身份、传输域与阅读资产。
- `node tools/test-bookshelf-original.js`：原版控制器准入回包、固定来源、迟到回包、重载和关闭清理。
- `node tools/build-book-comic-content.js --check`、`node tools/test-book-comic-player.js`：漫画资产摘要、内容派生和播放器生命周期。
- `node tools/test-book-comic-browser.js`：隔离浏览器中的生产 CSS、固定比例、字幕容纳和整页视图；不代替游戏窗口的点击、前后台切换验收。
- `scripts/run-bookshelf-tests.ps1`：覆盖换档中首图准备、普通入场拒绝、保存失败/重试、加载幕到漫画的交接、暂停计时和迟到回调；存储夹具不代替真实落盘。
- `node tools/test-bookshelf-viewmodel.js` / `node tools/test-bookshelf-shelf.js`：纯函数 ViewModel 状态投影、2D 贴图闭包及旧 3D 运行时退役断言。
- `node tools/run-bookshelf-flow-harness.js`：生产 2D 面板与模拟 Host/AS2 回执，覆盖默认「藏书」/「历险」/「角色档案」三分区、CF6 入场存档续玩与结算弹窗、原版语言切换与许可失败、`slotProfiles` 角色画像与 PM19 指纹、阅读器与 Esc 分层栈、返场双 rAF 握手、对账、Lee 隔离及三视口布局；不证明 Steam 许可或真实玩家旅程。
- 历史 3D 离线源目录（`tools/bookshelf-v4/`、`tools/bookshelf-graybox/`、`tools/bookshelf-shelf-extract/`）保留在 `tools/` 中备查，不进入运行时依赖闭包。
- `DevelopmentCollectionAccessTests` / `BookshelfOriginalContentTests` / `BookshelfTaskTests`：复用 Git 豁免且不调用 Steam、普通安装仍校验、跨库发现、开发存档稳定及隔离、缺失内容提示，以及许可缺失不读文件、巨大整数、篡改字段、切账号、内容租约、边界范围与准入撤销。
- `node tools/probe-bookshelf-original-runtime.js --collection-root=<本机合集目录> --out=<临时输出>`：明确 opt-in 的只读本机资产探针，以隔离 Chromium profile 执行生产 wrapper / CSP。11 个变体加载，外部请求封锁，以及 CF4/CF5 原版 SharedObject flush、旋转 session 后稳定键和实际读取。不会建立 Steam/Host 准入结论，不启动原 EXE，不导出 SWF。
- `CF7_TEST_BOOKSHELF_WEBVIEW=1`、`CF7_TEST_BOOKSHELF_ROOT=<仓库>` 后运行 `BookshelfOriginalWebViewTests`；`CF7_TEST_BOOKSHELF_CHAPTER=5` 可验证本机合集中的第 5 章，默认第 1 章。使用隔离 WebView2 profile 和不激活的离屏窗口，准入由夹具提供，内容选择、读取与资源 handler 均走生产实现；默认全量跳过，不与依赖窗口顺序的测试并跑。

提交、正式发布、合集 Steam 入口的真实账号许可链、完整原版关卡体验、所有自定义右键命令、完整存档游戏进度与重启续玩、人类视觉和输入验收仍是不同工作。最终 Host 全量与合并后的候选构建由主控协调，不用这里的叶门替代。

## 2026-10-05 正式发布

本轮源码 `1318feadfe8b4634fed80b3805d257189a36b821` 经本地 X509 与 GitHub hosted OIDC 双故障域构建，identity / closure 全等，production policy 47/47、strict v2 和正式安装校验通过。部署提交 `29976fd57732f0721a88530446ae8f1e6b03b7fe` 的[远端 Audit](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/37221863217)成功；机器证据归[本轮发布回执](evidence/bookshelf-rations-originals-release-2026-10-05.json)。

标准无候选参数入口仅完成 formal runtime 身份、Core路径与通信就绪启动检查，随后正常关窗；真实CF7存档与SOL前后逐字节未改变。该启动smoke不代签完整七图、配给与SP存档重启、Steam账号许可链、原作通关输入或听感验收。
