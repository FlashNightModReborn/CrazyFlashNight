# CFN-526 消费者资格、架构裁决与候选施工

工单：`CFN-526-SWF2ES-CONSUMER-QUALIFICATION-PRO-R0R6`。
日期：2026-12-23（Asia/Shanghai）。原始工具日志保留执行机时钟，不以报告日期重写日志。

## 裁决

**交付具有实际净收益的生产候选，保留 Draft 状态；未取得完整 Windows 玩家资格。**
升级可以分消费者推进，CF7 主运行时继续 FP20，书架默认继续 Ruffle。

|分支|裁决|可以消费的结果|尚未获证的范围|
|---|---|---|---|
|A 现役过场|CONDITIONAL GO 候选|0.1.66 精确依赖、17 片闭包、预热生命周期修复、对齐开发预览、完整打包白名单；0.1.63 独立回退实证|Windows/WebView2、真实 GPU/音频、完整 Host 场景与发布门|
|B 旧作书架|CF1 CONDITIONAL；商业 swf2es NO-GO 准入|显式双后端、CF1 固定 AOT、独立同步 storage、输入/音频/退场治理；CF2–6 本机私有 AOT 评估入口|CF1 完整玩家资格；CF2–6 真实授权与逐章实播；商业私有缓存生产接线|
|C 回归语料和工具|GO|Node/Chromium 版本差分、精确输入/包锁、120 次生命周期、CPU/字体/Hook/存档切片；已知失败保留|不将合成用例通过率转写成游戏兼容率|
|D 主运行时前置实验|CONDITIONAL 研究成果|多 SWF/closure 反例、codegen owner、存储与音频语义、AOT 身份、可复跑输入|不启动 #497 第二期；不宣称 #124/#116、XMLSocket、IME 或原生合成解阻|

报告与精确证据索引：`baseline.json`、`evidence-summary.json`、`consumer-inventory.json`。
上游详情见 [upstream-findings.md](upstream-findings.md)，Windows 与回退见 [native-handoff.md](native-handoff.md)，主运行时矩阵见 [main-runtime-matrix.md](main-runtime-matrix.md)。

## 1. R0 的独立性与身份

先写 `R0-independent.md`，再读取工单末尾 ChatGPT/Gemini 先验；该文件保持原样，不用事后结论改写预测。
领取主线 commit 为 `2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`，tree 为 `ca729865c9f7dca905b95cae95a2f61c7da23d4f`。
独立 R0 已先形成提交；最终候选分支为 `pro/526-swf2es-consumer-qualification-20261223`。

仓内正式 Runtime 元数据指向 `18750bf6eb399d6aa5d4b982e82d984c2e31c8ec`，不是领取 HEAD。
元数据中 build identity、payload closure 和 promotion 时间均冻结在 `baseline.json`；本轮没有检查用户机器当前安装目录，不能把这份仓内记录冒充已安装版本实测。
#43 已部署记录与本轮清册相符：16 部 AS2 登记影片，15 部有实际 XML 触发、18 个调用点，1 部预览专用；另有独立 AS3 资料片。FakeStageClear 维持原路线。

重新查询正式 npm/tag：候选仍为 `0.1.66`，tag `v0.1.66` 指向 `e33d2e3c5007b8a8d8aeb7532827bdc93d8f1e8e`；对照为 0.1.63。
`@swf2es/player@0.1.66` integrity：

```text
sha512-xV5oJbNu6nrZ835Y3sonhMk0Ogrs5ddKwnkkvoeLu/AeqzYeDYzG2GP/s13gVokHRUDLNjLG4KilXx+sWwgt1w==
```

GitHub releases/latest 返回 404，正式包身份来自 npm/tag，不能将该 404 当作无发行版。
锁定并检查了实际 npm 闭包、许可证、WASM 与产物；同属 0.1.66 的 codegen WASM 与冻结 0.1.63 恰好同 hash，这不等于整播放器未更新。
CLI AOT 生成 manifest 的 `compiler.version` 实际是 `0.0.0`，因此采用包锁、compiler identity、输入 SHA256 和派生 manifest 联合辨认，拒绝仅靠这个占位字段。
既有 Ruffle 包 metadata 为 `@ruffle-rs/ruffle 0.3.0`，以现役五文件 hash 为权威，本轮没有升级 Ruffle。

## 2. 实际生产候选与收益

### 2.1 过场生命周期与开发预览

原预热对象的销毁和迟到异步完成缺少完整 owner 收口。独立反例在冻结实现上为 5 FAIL/1 PASS，候选为 6 PASS。
候选明确处理预热对象归属、取消时的资源终止、完成后的已销毁状态与各 owner 清理；沿用现役 port/session、首帧和完成权威，不新增剧情/结算主控。
开发预览与正式 admission 清册从同一 catalog 派生，支持同资产 swf2es/Ruffle、暂停和单帧，销毁或切核均收口；非准入资产仍不进入正式剧情。
保留的局部限制：预热 Promise.all 若资源/编译失败而 renderer 已成功，后者会由 owner 集合保留到该 session 关闭；随后 fallback 可能短暂出现两个 GL owner，最终都会释放。本轮没有把它误判为永久泄漏，也未为此扩大重构。

现役 private `dist/media/sounds.js` 的 `setMixerMix` 暂留。当前正式公开 API 没有等价主增益入口；构建同时检查精确版本闭包和 private 导出，实播检查双声道增益。
退役条件是上游公开提供同等功能、音轨和音量回归通过；不因“看起来私有”而删除已有音频合同，也不建立长期 fork。

0.1.63 与 0.1.66 的 16 部 AVM1 和独立 AS3 完整套件均已执行通过，包含自然尾帧和已有异常/跳过/迟到分支。
跨版本阴影签名出现差异后，另取 `movie_gk_11_4` 十个检查点、shadow 两分支，逐版重复测量：40 组同版重复全等；20 组跨版对照中 12 组有差异，最大仅 45/589,824 像素（0.007629%），均为 RGB 单通道 ±1 LSB，alpha 全等，无大于 1 的差值。
第一分歧是第 1 帧的两个不透明像素。PNG 和原始 RGBA 均保留。这是有界、舍入量级的实测差异；没有凭空归因为抗锯齿，也未宣称未采样帧全等，Windows 合成仍须实机验收。

### 2.2 书架的最小后端接入

后端选择仅在该书架实例中生效，经 iframe fragment 表达；Host `prepare/release` 命令与 payload 不扩张。
Ruffle 为默认；选择 swf2es 必须显式重载，无自动换核、无跨后端续写。
CF1 使用固定输入 hash、195 个 AVM1 action blocks 的构建期 AOT。实际导航和相对 base 显式传入；Host 仍只提供固定路由和白名单。
CF2–CF6 的 swf2es 状态是 `not_qualified`，对应运行资源不准入。商业输入和派生代码不入仓、不分发；只交本机合法资产的私有 AOT 成本评估，不制造未验证的生产编译缓存服务。

书架隔离域与 overlay CSP 均未放宽，没有新增 `unsafe-eval`、任意文件/网络、通用 Host 对象或 TCP 代理。
真实浏览器中的 Ruffle PASS 限于加载、控制、CSP、撤销和退场；同一固定点击序列的截图仍在 GO 页，尚未确认命中教程入口。没有把它当作教程/移动或两后端等价可玩的证据，也没有据此直接判为回归。视觉复核纠正另存，原始报告保留。
现役 Steam 所有权/DLC/开发豁免、账号与章节/语言路径、UTF-16LE BOM 身份文件、exact session、资源大小和导航约束继续由原 C# 权威控制。
新增 Host 测试链接实际生产类，覆盖资源闭包与拒绝路径；可移植 runner 只替换 WinForms 日志 sink，不复制或简化许可实现。
每次受保护资源请求仍由 Host 复核；客户端另在恢复播放前及周期性请求中复核 lease。周期设为 2 秒，后台计时可受平台调度影响；它不等于每次 localStorage 写入都进行 Steam 授权。

### 2.3 持久化：本轮新增且有实证的防线

实际 0.1.66 VM 会吞掉显式 provider 的首次读取异常，返回空基础对象；若后续 set 可成功，flush 可以返回 true，并写出 40 B。
因此，“自定义 provider 抛错”不足以保护未读原档。候选 provider 将第一次存储故障锁存，整个会话后续 set/remove 均拒绝，错误状态不能被空对象 flush=true 清除。

其他行为：同步浏览器 API、明确 quota/静默拒写/清除失败、稳定后端独立命名空间、旧 writer owner 拒绝、正常退出与旧会话 close 不抢新 writer。
CF1 沿用现役公开本地章节路径；商业身份继续继承账号或独立开发仓库摘要。
Ruffle 原 key/原档保持原样，无自动迁移。浏览器 profile 真实关闭重启与合成档重读已执行，**不宣称断电或物理耐久写**。

### 2.4 输入和异步退场

独立 review 在真实 CF1 中发现：按住右方向键和 E 后直接 destroy，`setActive(false)` 的延迟 microtask 被停止状态跳过，销毁后 VM 仍记为按下。
候选在 destroy 前显式使用现有 VM key release，并加入不给 keyup 直接退场的负控。暂停、失焦、鼠标按钮与组合键也有 VM 状态观测，不能只凭 DOM 事件已发送声明成功。
音频 owner 限于隔离原作 iframe，不新增 CF7 BGM 租约。异步 close 的拒绝需要在 owner 层保留并汇总，父侧 bounded removal 只是回收兜底，不能当保存/音频清理成功。
新 prepare 与旧 exact-session 退场顺序化，避免新 writer 抢占正常旧档 flush。延迟挂载与焦点/退出的边界在独立审阅后追加实证。

### 2.5 发布闭包修复

真实每日 selector 的旧配置只收入 `runner.html`，会漏掉 `runner.js`、`codegen.wasm`、`LICENSES.txt`。修复前生产 selector 测试为 1 FAIL/1 PASS。
新增精确四文件白名单，避免把整个生成目录变成任意代码分发口；本轮不扩大 `_swf2es/**`。
过场 manifest 从 5 项提升为四个运行文件加 17 部影片的 21 项，记录九个实际源输入与 npm 依赖。
书架生成器锁定 CF1 输入、生成模块、WASM、LICENSES、manifest 与 Host 白名单。
两个消费者均进入既有发布 preflight，post-copy 再验真实包字节，拒绝缺失/损坏/私有 AOT/假 manifest/错 SWF/符号链接。源码与相关 gate 纳入现役 runtime-inputs policy。
同时保留现役 Ruffle 的两个上游 LICENSE 原件：旧 selector 会排除它们，新增负控复现后移除该排除项；Ruffle 引擎与 Host 资源权限不变。
云端没有发布 ZIP、promotion 或更改 runtime-release-consensus。

## 3. R1：升级有三项真实修复，第二批失败继续保留

8 个公开合成 ZIP 的 release SHA、逐件输入和 FP oracle 均被冻结。
18 用例 × 2 版本 × Node/Chromium = 72 项真实结果：18 PASS、54 FAIL、0 BLOCKED。
每引擎 0.1.63 是 3 PASS/15 FAIL；0.1.66 是 6 PASS/12 FAIL。两个引擎一致，不能将这些数字解释为兼容率。

|报告|0.1.66 实测裁决|
|---|---|
|#1638 UTF-16 BOM|修复，PASS|
|#1639 动态导入 base|修复，PASS|
|#1640 imported clip actions|修复，PASS|
|#1665 引用重绑定|2 FAIL，no-rename/parent-only 两对照 PASS|
|#1666 unload/remove closure|2 FAIL；删除容器与自由变量 owner 可分离|
|#1667 stroke hitTest|水平/反向 2 FAIL，垂直对照 PASS；禁止统一 `<`/`<=` 替换|
|#1668 attachMovie|1 FAIL；不以全局 DFS 修补|
|#1669 loadBitmap|5 FAIL；保留反直觉的 FP20/35 可见性 oracle|

FP20/35 是公开归档 oracle，本轮没有重新执行合法 Flash reference。原 oracle 通过 HTTP 收集，比较保留重复次数的多重集，不能据其裁决严格总事件顺序。
#1668 的 mixed-library attachSound 对照不在八个可获取 ZIP 内，本轮 NOT RUN，给本机明确补证入口。
这些开放差分未被先验当作旧作必然阻塞，也未被“上游 closed”掩盖。

## 4. AOT、JIT 与成本裁决

**CF1 生产候选采用 AOT；现役过场保留 JIT。** 两个消费者的权限和固定资源结构不同，不做强行统一。
Node 的同 hash AOT/JIT trace 已一致。过场 AOT 又实际构建并在 strict CSP 下自然运行 17 片，包括 AS3 builtin/playerglobal；缺 AVM1/AS3 builtin 模块负控显式失败。
AOT 额外派生闭包为 3,208,622 B，实际运行资源请求合计 6,997,824 B、42 个文件，包含需要保留的 `.log` 元数据。
这证明固定资源的 AOT 可行性，不证明 Windows 冷启动/内存/构建成本更优；软件 GL 重观测不是性能承诺。生产阶段不额外改造预热和 readPixels，也不删除现役 JIT 所需能力。

CF2–6 私有 AOT 只能在本机合法安装和固定 hash 下评价，缓存位置与 key 至少绑定账号授权域、章节/语言、SWF hash、编译器/lock identity，缓存不是授权凭据。
独立受限 JIT 会引入新的文档/CSP/网络和动态库证明负担。本轮没有证明相对于 Ruffle 的净收益，裁决为 NO-GO 生产接线。
具确认合同的 Host 存储同样暂不引入：异步 postMessage 入队不等于同步 flush；本轮显式浏览器 provider 足以覆盖已开放 CF1，不扩张 Host 写权限。

## 5. R4/R5：可复用实验与不能推断的结论

120 次正常生命周期来自 12 个独立 OS 进程组，每组十轮、每轮 100 帧，包含静态、动态子 SWF 和导入库，有/无逐帧观测对照。
销毁后所有样本 `heldActions=0`；故意保留三实例的负控为 3，普通 destroy 后为 0。两版本 WASM 高水位均 1,376,256 B。
这证伪了“源码闭包出现 bytes 就证明所有输入永久钉死”的强结论；JS closure、compiler action 输入、WASM 缓冲、ES module cache、纹理和 PCM 是不同 owner。
RSS/V8 在有限窗口有正斜率，不能宣告无泄漏或解释历史 1.7 GB。没有强制 GC/context loss。Windows 私有提交、GPU、PCM、真实音频和长时窗口仍 NOT RUN。

真实 Node CPU 切片 13 PASS/2 FAIL：manual step 产生 245,760 B RGBA，mask 实际截断，设备字体 provider 实际出字；缺字体负控明确 missingDeviceText，不能冒充完整抽帧。
Hook 原函数恰好执行一次、卸载与故意吞 original 的负控都验到；destroy 后迟到 scripting 不执行。
两项保留 FAIL 是 Sound.loadSound 空桩、getLocal 吞读错误。前者以同一 fetch host 的 XML 请求作正控；后者直接驱动了生产防御。
当前 CF7 音频经过实际 include、manager、AudioBridge、ServerManager 与 Host AudioTask 可达链审计，不能把上游空桩直接等同现役 BGM 阻塞，详见主运行时矩阵。

## 6. 证据分层与未完成实机项

机器可读 `evidence-summary.json` 给出每条执行结果和原始证据 hash。初次环境缺依赖、稀疏文件缺失、软件 GL 并行时限等失败均保留，修复环境后另写 final，未重写旧日志。

|已运行范围|结果与边界|
|---|---|
|两版现役过场|各 17 部完整自然结束及既有分支 PASS；软件 GL，非 Windows Host|
|严格 AOT|17 部 PASS；缺 AVM1/AS3 builtin 两负控按预期失败|
|书架真实浏览器|5 模式 PASS；CF1 教程/移动、持键退场、profile 重启另有证据；Ruffle 限 controls-only|
|书架定向夹具|controller 46、storage/audio 22、teardown 57、loading/close 9、私有 AOT 入口 7，均 PASS|
|真实 Host 类的 portable 测试|36 PASS，0 skip；不等同 Windows/WebView2/Steam|
|Windows 目标编译|.NET 10.0.300，0 error/110 warning；Windows 全量执行 NOT RUN|
|现役 AS2 源码夹具|场景准入 38、回调/超时 15，均 PASS；不代签原生 AVM1|
|发布 selector / 字节闭包|19 PASS；39 项 Windows ZIP/安装测试明确 skipped|
|公开兼容语料|72 结果：18 PASS/54 FAIL，已知差分保留|
|独立生命周期组|120 次普通 destroy 的已测 owner 检查 PASS；不宣称总体无泄漏|
|Node CPU/Hook/存储/音频切片|13 PASS/2 保留 FAIL；字体与 mask 真实绘制|

没有把构建、源码夹具、真实 VM 切片、浏览器和 Windows 玩家资格混成一个 PASS。
Windows 商业授权/11 变体、真实 WebView2 窗口与 Host 输入、声卡/音量/暂停、中文字体/IME、实际崩溃重启、进程/GPU/PCM 归属和正式全量发布门见 native-handoff。

PR 首轮原生运行时 CI 正确拒绝了未绑定的四个 portable harness 输入：`Directory.Packages.props`、`HostQualification.csproj`、`packages.lock.json`、`PlatformLog.cs`（均位于 `tools/swf2es-host-qualification/`）。随后将四个精确路径补入 `domains.policy.fixedFiles`；它们是资格测试输入，不参与正式 Launcher 产物。没有修改 classifier、原生 gate 或已部署 release consensus，也没有增加泛化排除规则。首次失败日志保留，追加提交后的 CI 状态另载于交付回执；GitHub Actions 的 Windows 结果仍不能代替真实 Steam、WebView2 交互和物理设备验收。

## 7. D1–D9 与 R0–R6 对照

|合同/阶段|处置与证据|
|---|---|
|D1 / R0|领取 commit/tree、现役 Runtime 元数据、资产 hash、npm/tag/实际包、工具链与独立预测分别冻结|
|D2|CF7 剧情/暂停/奖励/存档权威未迁移；原作无 CF7 写档或奖励；精确 session/自然尾帧和迟到回调保留|
|D3|CSP/权限不放宽；商业资产和派生代码不进云端/仓库/发行；仅封闭资源路由|
|D4|显式同步 provider、故障 latch、稳定 namespace、旧 writer、防跨核覆盖；不宣称物理落盘|
|D5 / R4|有无观测/多 owner/十轮与负控实测；明确 Windows/GPU/PCM 缺口，不以强制回收求绿|
|D6|复用 Host/书架/过场/packer/preflight；精确包锁、许可和21资源闭包；private mixer有退役条件|
|D7|未替换主 FP20、未启动 #497 二期、未改原生合成/玩法/许可|
|D8|修复前生命周期/selector/输入反例、storage故障、模块miss、字体负控、已知 FAIL 与 NOT RUN 显式保留|
|D9 / R6|独立分支、候选提交、Draft PR、Issue 回填、Library 报告/原始证据/补丁/本地入口；不合并、不发布、不关单|
|R1|版本化公开语料、Node/Chromium、归档 FP oracle、首分歧与待发上游草稿；attachSound缺归档项显式接续|
|R2|17片与分支、严格AOT可行性、预览/打包/回退候选；Windows全链资格待本机|
|R3|实际CF1交互候选、存储/授权/输入/异常负控与11变体接续；商业生产准入明确拒绝|
|R5|真实CPU/字体/遮罩/Hook/AOT/音频/存档实验及#497问题矩阵；不把旧作通过代签CF7|

本轮的成功条件是可审阅、可复跑、可独立回退的候选和明确裁决。生产推广仍由本机补证与维护者决定。
