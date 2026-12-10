# CFN-433 Web 交接

基线：`674ea5d7213d72da167f55bb6ee930c4975fe793`。只修改面板、其 harness/QA 和运行脚本，共 4 文件；未提交。

- `audio.paused` 布尔字段为 Host 暂停投影；每包校正本地乐观状态。重开后首个权威样本前暂停按钮 `aria-disabled=true`、提示“正在读取播放状态”，保留键盘焦点但鼠标/Enter/Space 均不发命令；收到暂停投影后首次有效点击发一条 `resume`。旧 `p=1` 可确认播放，`p=0` 不解锁等待态。
- 补实际探测原因文案；成功原因不再写成不兼容。所有行保留原始 `data-reason`，包括成功、异常 availability 及带空白字符串；业务准入仍以 Host availability 为准。
- 自动定位交给浏览器 `scrollIntoView` 处理缩放与 CRT 变换；二层 rAF 跨过一次绘制后仅一次校正 `content-visibility` 实测行高。关闭、替换 DOM、当前曲变化时不消费迟到校正。

## 可复跑

Windows（仓内现役命令）：

```text
node tools/run-jukebox-harness.js --browser edge --viewport 1920x1080
```

云端本次实际命令（三个 viewport 分别为 1024x576、1366x768、1920x1080）：

```sh
CF7_CHROMIUM_PATH=/tmp/chromium NODE_PATH=/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules node tools/run-jukebox-harness.js --browser chromium --viewport 1920x1080
node --check launcher/web/modules/jukebox/jukebox-panel.js
node --check launcher/web/modules/jukebox/dev/qa-suite.js
node --check tools/run-jukebox-harness.js
git diff --check -- launcher/web/modules/jukebox tools/run-jukebox-harness.js
```

浏览器由临时 `@sparticuz/chromium@158.0.1` 提供，实测版本 `Chromium 158.0.8127.0`，未写入项目依赖。Playwright 使用云端预装包；runner 仍优先本地 `launcher/perf` 锁定依赖。三个 JS 语法检查与 scoped `git diff --check` 均 exit 0；浏览器整套 exit 1 的已知原因见下表。

## 证据结果与边界

| 源码 / QA | 实际结果 |
|---|---|
| 原面板 / 原 30 例，1920 | 29 通过，1 原有失败 |
| 原面板 / 新 36 例，1920 | 29 通过，7 失败：6 条新增全部红，另 1 原有失败 |
| 首轮候选 / 新 36 例，三视口 | 每个 35 通过，1 同一原有失败；6 条新增全部绿 |
| 首包门控修前 / `pause-before-first-sample`，1920 | 0 通过，1 失败：3 次同步输入发出 3 条错误命令（消息数 expected 2, got 5） |
| 首包门控后、定位仍为单层 rAF / 新 37 例，1366 | 35 通过，2 失败：原有布局失败及缩小定位偏心 51.187px；原样保留 `final-attempt-1366.json` |
| 最终候选 / 新 37 例，三视口 | 每个 36 通过，1 同一原有失败；7 条新增全部绿，见 `final-1024.json` / `final-1366.json` / `final-1920.json` |

新增 7 例：`availability-reason-codes`、`availability-success-reasons`、`pause-close-reopen`、`pause-host-projection`、`active-scroll-upscaled`、`active-scroll-downscaled`、`pause-before-first-sample`。既有 `pause-resume` 只调整 setup 为等待首包授权，原 toggle 断言保留。

原有失败为 `no-settings-scroll`：设置区 `scrollHeight=352`、`clientHeight=348`。1920 同视口改前/改后证明为既有问题；1024/1366 未另跑原 30 例基线，只能确认候选同样 4px 溢出。未放宽断言、未改无关 CSS，不能宣称全套全绿。Windows Edge/WebView2 应复核此差异。

归档整套运行的 `failedRequests`、`brokenImages`、`pageErrors` 均为空（0 未捕获 JS 异常）；控制台仍有基线即有的 `required Icons loader is unavailable` harness 诊断，不能表述为“控制台零 error”。

原始 JSON 为本目录 baseline/red/green/final 文件；候选文件哈希见 `candidate-web-sha256.json`。这是 Mock Host + 真实 Chromium 的 DOM/协议测试，不代签真实 Windows Host/Flash/设备验收。
