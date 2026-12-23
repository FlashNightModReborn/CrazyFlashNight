# R2 · 现役过场、固定 AOT 与开发预览

日期：2026-12-23。冻结 main：`2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`，tree：`ca729865c9f7dca905b95cae95a2f61c7da23d4f`。本 lane 的目标文件已经冻结，未执行 commit、push、merge 或 promotion；由主 Agent 统一提交。

## 裁决

**0.1.66 云端行为生产候选 GO；正式推广 CONDITIONAL，仍需 Windows/WebView2、真实输入、NativeHud 合成和物理音频验收。固定资产 AOT 功能可行，但不切换当前 JIT。**

候选包含明确的工程收益：预热和异步启动阶段具备可收口的显式 owner；全部 17 个 SWF 和实际依赖进入可复跑发行清单；开发面板复用生产播放器做同资产对照；构建混装、入口缺失、清册漂移和回退旧锁文件缺元数据均有真实负控。没有新增通用播放器框架，没有改 CF7 剧情、暂停、输入、奖励、结算或存档权威。

## 实际产物和闭包

stage-motion 的 player / codegen / format 精确固定 `0.1.66`，实际安装的 7 个 swf2es 包版本一致。esbuild 为 `0.25.12`。上游 tag commit 由 R1 独立发行调查绑定 `e33d2e3c5007b8a8d8aeb7532827bdc93d8f1e8e`；本 lane 对实际 npm 锁文件和生成文件复建验证。

schema 2 的 `tools/stage-motion/runtime-manifest.json` 覆盖 4 个运行文件 + 17 个 SWF，共 **21 文件、6,201,491 bytes**，记录 9 份生成输入 hash、7 个发行依赖的 integrity/许可。旧锁文件缺少 license 时写 null；冻结 LICENSES 原件依然受 hash 校验。生产 verify 为只读，不依赖 node_modules。

四件运行包从 3,811,194 增至 **3,877,445 bytes，净增 66,251 bytes**；变更来自 runner.js 和许可证中的版本标识。codegen.wasm 和 runner.html 与冻结版本逐字节相同，生产 CSP 未变化。完整 hash 见 `runtime-delta.json` 与 `R2-final.json`。两次重建与初始候选四件包逐字节一致。

`setMixerMix` 在实际发行包公共入口中没有等价导出；保留精确版本的私有导入，构建检测符号并拒绝缺失入口。真实 AS3 回归观察到主音量 0.31 的 AudioParam 写入和解码播放路径。退役条件是上游提供可公开导入、保持流音轨及主混音语义的 API，并通过同一音量回归；不拿每条声音的局部增益重写替代同一语义。

主 Agent 独立处理 runtime-inputs、packer 白名单和 postcopy audit，并在 `stage-rollback-evidence` 完成冻结 0.1.63 的 npm ci、原 build 和精确四件产物复建。不要复制本目录所有原始 RGBA 到 Git；选取报告、必要日志和代表图即可。

## 实测矩阵

环境：官方 Chrome for Testing `159.0.8154.112`，Linux，SwiftShader WebGL2。完整下载身份见 `../toolchain/chromium-identity.json`。没有关闭证书验证、CSP 或浏览器网络安全。音频输出使用 headless 静音参数，因此音轨 hook 不是扬声器验收。

| 实验 | 0.1.63 | 0.1.66 / 候选 | 证据 |
| --- | --- | --- | --- |
| 16 部 AVM1，每帧逻辑与像素扫描、精确尾帧 | PASS | PASS | baseline-motion.log / candidate-motion.log |
| 额外阴影参数分支、遮罩、预乘 alpha、淡出、输入焦点、旧队列/缓冲释放 | PASS | PASS | 同上 |
| AS3 674 帧自然结束、真实流音轨、改键/repeat/Esc/click、缺片/停滞/迟到、精确退场、3 视口 | PASS | PASS | baseline-film-audio.log / candidate-film-audio.log |
| 显式 owner 故障注入六项 | 5 FAIL、1 PASS | 6 PASS | lifecycle-before.json / lifecycle-after.json |
| 混装、私有入口缺失、清单 hash、预览清册漂移、旧 lock 缺 license、重复构建 | — | 6 PASS | build-closure.json |
| 实际开发面板，swf2es 暂停/单帧/结束，实际 Ruffle 切换与关闭，未准入片拒绝，旧回包拒绝 | — | PASS | preview.log |
| 严格 JS CSP 下固定 AOT，全部 17 片与两个缺模块负控 | — | PASS | aot-browser.json |
| 阴影片两版本、两参数、每版两次、10 个关键帧的 RGBA 差分 | 40 组同版重复相同 | 跨版最大 RGB ±1，alpha 相同 | visual-diff/report.json |
| Windows/WebView2/真实 Host/显卡/输入/物理音频 | NOT RUN | NOT RUN | 本机接续门 |

不是把加载成功当结束：AVM1 的最后事件必须是对应登记尾帧；AS3 根时间轴必须到 674 且停止。完整 AVM1 套件继续检查每帧 premultiplication、遮罩、透明区域、原 authored unload，以及 AS2 和 Host 源码的帧预算、18 个现役入口和保留的 FakeStageClear。Host bridge 在浏览器测试里模拟，真实跨进程共享缓冲与游戏剧情权威仍由本机资格门承担。

AS3 两版实际音频 hook 均记录 `AudioContext.state=running`、音频时长 `22.4914285714s`、非零 peak `0.3895061612`。0.31 增益写入断言通过；这没有证明物理声道/设备听感。

## 已出现的视觉差异及反证

原有阴影签名在两个版本之间不同，未直接归因为抗锯齿。进一步执行了 `test-visual-diff.cjs`：同一 movie_gk_11_4、同分辨率和输入、两种阴影分支，各版本重复两次；采集 80 份原始 RGBA 与可审阅 PNG，形成 40 组同版本和 20 组跨版本比较。

- 同版本 40 组都逐像素相等，排除了本次样本的随机波动。
- 跨版本 20 组中 12 组有变化，最大单通道差 **1/255**，alpha 差始终为 0。
- 最大变化为 frame 30 的 **45/589,824 像素，0.007629%**；没有大于 1 的通道差。
- 第一帧已经出现 2 像素差异：`(927,473)` 的 G 为 12→11，`(927,472)` 的 G 为 25→26，两者 A 都为 255。
- 两张 frame 60 图已人工查看；代表性 frame 30 对照和差异位置见 `visual-diff-frame30.png`。这些是极少量颜色量化级变化，未发现采样中的结构或透明度变化。

没有定位到上游具体哪条浮点运算，故不标作“AA 修复”。也没有把稀疏结果外推为所有未采帧逐像素一致。全片业务断言和这份有界证据支持云端行为候选，Windows 合成与观感仍需验收。

## AOT 结论

`qualify-aot.mjs --out <仓库外目录>` 校验固定资产 hash，以锁定 CLI 输出逐片模块。AVM1 各自独立 manifest；AS3 包含电影 ABC、builtin、playerglobal；运行时按当前片选择完整 manifest。没有硬改生产预热或像素回读。

严格实验 CSP 移除 JavaScript unsafe-eval/blob，只允许 Wasm 编译。17 部正向路径均自然结束，未记录 JS CSP 违规。删除 AVM1 或 AS3 builtin 模块后，上游尝试动态 JS 编译，被 CSP 阻止，播放器明确失败；不能静默继续。这个负控证明严格模式依赖完整闭包，而不是证明上游从不尝试回退。

实际请求 42 份 runner/Wasm/AOT 文件，共 **6,997,824 bytes**；新增编译闭包 **3,208,622 bytes**。AS3 的三份 `.log` 是预编译缓存实际读取的数据，不能因扩展名认为可删。完整请求和 hash 在 `aot-runtime-closure.json`。再次构建后全部 42 份文件与成功浏览器使用的字节一致，见 `aot-rebuild.json`。

CLI manifest 的 compiler.version 为占位 `0.0.0`，真实绑定为锁文件、npm integrity 与 compiler.identity，不能仅看该字段。AOT 实验生成文件不进入生产白名单。本轮没有在 Windows 证明冷/热启动、重复进退场或进程内存净收益；不因严格 CSP 可行就切换全部后端。生产继续 JIT，保留现役预热。

## 失败记录和边界

失败记录均保留，没有删除断言或篡改成 PASS：

- 初始完整 AVM1 套件的 30 秒整片测试墙钟在软件 GL 加逐像素扫描下超时。两版均用显式 CFN_STAGE_TEST_TIMEOUT_MS=120000 重跑，原默认 30000 保留，生产时限不动。
- 同时运行多个软件 GPU 浏览器时，旧 AS3 的 35 秒结束等待、新 AS3 的 30 秒截图分别超时。保留 concurrent-failure 日志；之后使用 browser-qualification.lock 串行，原断言及期限不变，两版 PASS。所有这类耗时都不用于声称性能改善。
- 开发预览的初始测试 force_close 缺少现役 Panels 必需 reason；修正测试请求后通过，未修改生产 Panels。
- AOT 首轮把 19 帧短片只采成一个检查点，随后错误地要求至少两个；另一轮把 AS3 放进离屏 AVM1 容器，RAF 不启动。均保留原始失败，改为末个非终止帧检查点与可见 film 容器后通过。
- 为今后复跑增加的正向 CSP/未捕获错误断言，已用本次捕获的原始数据单独审计，见 aot-observation-audit.json；它不是额外新一轮浏览器运行。

剩余局部风险：prime 的资源并行获取若 asset/code 失败而 renderer 已创建，可持有该 renderer 到 session 整体关闭；后续另片启动时可能短暂有两个 GL owner。本轮关闭路径已负责销毁，没有据此声称永久泄漏或内存立即下降。没有为这个低优先级项继续扩框架或改已完成资格的 bundle。

## 本机接续和目标文件冻结

`tools/stage-motion/README.md` 给出 npm 精确重建、只读 verify、build/lifecycle/browser/preview/AOT/视觉命令，以及 Windows AS2/Host 测试入口。接续必须使用独立 cf7_agent_ 槽位和真实现役 XML/preview_cutscene 入口，检验前后场/失焦/对白/暂停与恢复、首帧前故障回退、首帧后不得重播、改键、连开关、真实音频 0/31/100 与 BGM 租约恢复。失败保留完整证据并退回精确冻结 0.1.63；回退后的旧 runner 不显示新增 AVM1 预览画布，应明确诊断能力降级。

已冻结的目标为 `tools/stage-motion/`、`flashswf/_swf2es/`、`launcher/web/modules/{stage-swf,cutscene-test}.js`、`tools/test-stage-motion-browser.js`、`tools/test-stage-film-browser.js`、`tools/test-cutscene-preview-browser.js`。15 份核心源码/测试的精确 hash 在 `R2-final.json`，manifest 已刷新并只读验证通过。最后 `git diff --check`、定向 Node syntax、只读 verify 全部通过。无未决浏览器或后台命令。
