# 开发播放器页面

由上一级 `build.ps1` 生成和部署。正常入口是仓库根目录的 `automation/dev.ps1 -MainBackend Swf2Es`，请按开发入口说明准备隔离环境。这里仅有 AVM1 浏览器层，不能单独双击 HTML 启动。

## 单独核对适配器

在此目录用 Node.js 22.18 或更新版本与 npm 执行。测试不读取影片、不打开 TCP、不写真实存档。

```powershell
npm.cmd ci --ignore-scripts --include=dev --include=optional --no-audit --no-fund
node --test bridge.test.mjs
node build.mjs
node build.mjs --check
```

`package-lock.json` 锁定依赖。`build.mjs` 校验全部 7 个 `@swf2es/*` 包版本为 `0.1.75` 并校验 `codegen.wasm` 哈希，输出 `dist/index.html`、`player.js`、`codegen.wasm`、`LICENSES.txt`。`--check` 对现有 dist 逐字节复核，并拒绝额外文件。上级脚本成功发布后，`-ReuseOnly` 依据源文件和发布目录的哈希核验缓存。它无需 Node，也不会重新构建或重建用户配置。

## 运行边界

- 唯一宿主页为 `https://cf7-dev.local/index.html`，依赖 WebView2、WebGL 2、WASM 和 AVM1 即时编译。内容安全策略仅在这个隔离开发页面允许动态编译。宿主限制页面导航、网络请求及本地文件路由。不能把这套宿主用于不受信任的 SWF。
- 影片使用稳定虚拟 URL `file:///C:/resources/CRAZYFLASHER7MercenaryEmpire.swf?cf7R1PassiveInput=1`。文件请求仅允许本地虚拟路径下的 GET，路径逐段编码交给宿主二次校验。`launcher_ports.json` 提供本次会话端口。XMLSocket 仅允许该端口的本机地址，交给宿主按二进制顺序收发。没有 HTTP 端口扫描回退。
- Core 持有键盘和焦点，向 AS2 提供被动输入。页面仅接收宿主转发的指针。对齐 1024×576 等比居中画面，保留拖动出界坐标。撤销使用取消释放和离开，避免普通按钮释放。AVM1 仍可收到全局 mouseUp 与 releaseOutside。侧键与水平滚轮只同步位置。重绘回执表示已调用渲染和 GL flush，桌面实际呈现仍须等宿主捕获帧。
- 前台动画、备用定时器、宿主 `pulse` 共用单调时钟。`player-ready` 表示桥已接收消息。`probe.loaded` 表示影片已启动，`frame` 是根时间轴帧号，`steps` 是累计推进步数，`draws` 包含强制重绘。`socket`、`sent`、`received` 分别为打开次数、发送调用次数、接收数据块数。它们不能代替协议握手、游戏可用或用户听到声音的验收。
- 启动初始化时，宿主先注入只读 `globalThis.__cf7Lab` 开关，页面在创建 AVM 与渲染器后无条件发送 `dev-settings` 回执（含 `imageDecoding`、`imagesAtUse`、`drawer`、`phaseProfile` 等生效配置），宿主补齐 `runId` / `parentPid` 后写入 `projector-*.log`。同时宿主读取 Core 注入的 `CF7_PROFILE_*` 锚点（`CF7_PROFILE_RUN_ID`、`CF7_PROFILE_PARENT_PID`、`CF7_PROFILE_QPC_ORIGIN`、`CF7_PROFILE_QPC_FREQ`、`CF7_PROFILE_UTC_ORIGIN`）并写入 `profile-anchor`（`v=2`），供 [`tools/profile-analyze/`](../../../tools/profile-analyze/README.md) 将侧车日志与 `logs/perf-sessions/*.jsonl` 对齐到同一单调 QPC 时间轴。
- SharedObject 仅经宿主同步存储。读取空串表示缺失，`-` 表示已存在的零字节值，其他内容为 Base64。写入或删除须明确返回 true。`storageErrors` 记录未确认操作。`shutdown` 停止动画、取消指针并销毁播放器，`stopped` 表示关闭流程结束。检查错误日志和存储读回才能判断具体存档是否成功。
- 适配器不记录存档、报文、原始异常详情或 ActionScript trace。独立单测覆盖 URL 边界、业务端口限制、二进制与空值、指针顺序与取消。WebView2、真实 Core 握手、声音、键盘、窗口捕获和重启恢复须通过开发入口另行核验。
