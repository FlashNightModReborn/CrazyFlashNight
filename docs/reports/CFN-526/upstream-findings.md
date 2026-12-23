# CFN-526：上游语料、内存 owner 与 Node 消费者结果

日期：2026-12-23（Asia/Shanghai）。游戏领取基线 `2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`。
本报告覆盖 R1、R4、R5 的已执行切片；过场、书架及 Windows Host 资格分别由对应消费者报告负责。

## 裁决

**语料/工具 C：GO，作为升版前按需回归入口。主运行时前置实验 D：CONDITIONAL。**
0.1.66 确实修复三项首批报告；五类第二批 AVM1 差分仍在 Node 和真实 Chromium 同时出现。
这可支持选择性消费端升级，不能支持 CF7 主运行时已合格或旧作已可玩的结论。
未修改上游引擎、未建立 Fork、未发送上游 Issue/PR、未迁移主运行时。

额外发现一个应由消费端立即防御的持久化陷阱：`SharedObject.getLocal` 吞显式 provider 的读异常，若后续写入允许，`flush` 会返回 true，并写出空对象基础上的新数据。
对 provider 读失败锁存后，后续 set/remove 必须持续拒绝；空对象 flush 可完全不访问 provider 就返回 true，因此后端错误状态不能被 flush 返回值清除。
该结果已反馈到书架候选施工，并留有原生 AVM1 API 复跑入口。

## 发行身份

- npm `@swf2es/player` 的 `latest` 仍是 **0.1.66**；不是从 main 推测发行状态。
- tag `v0.1.66`：`e33d2e3c5007b8a8d8aeb7532827bdc93d8f1e8e`。
- 冻结基线 `v0.1.63`：`e775d703bc0083fc5b368b4871e434d566ffe629`。
- GitHub `/releases/latest` 返回 404；项目采用 tag/npm 发行，不能把没有 GitHub Release 理解为没有发行版。
- player 0.1.66 npm integrity：`sha512-xV5oJbNu6nrZ835Y3sonhMk0Ogrs5ddKwnkkvoeLu/AeqzYeDYzG2GP/s13gVokHRUDLNjLG4KilXx+sWwgt1w==`。
- `upstream-identity.json` 保存 16 组实际测试包的版本、依赖、tarball integrity、gitHead、许可证和体积；`package-lock.json` 锁定别名基线与候选各自依赖闭包。
- 实际 CLI 产物中 `manifest.compiler.version="0.0.0"`，而 npm 包是 0.1.66。编译器身份为 `b363c503908f917e74aa27a5af4e9dd48981c703717c9a45c7263ac655bdc056`。应绑定 npm lock/identity/input hash，不单独信该占位版本字段。

## R1：72 个真实执行结果

8 个公开维护者合成 ZIP 均下载并验证 release SHA-256。逐件 SWF、数据文件及 FP oracle 再验 hash，原包 runner 未执行。
18 用例 × 2 版本 × Node/Chromium 两引擎 = **72 结果，18 PASS / 54 FAIL / 0 BLOCKED**。
每个引擎：0.1.63 为 3 PASS / 15 FAIL；0.1.66 为 6 PASS / 12 FAIL。两个引擎的语义结果相同。

|报告|候选 0.1.66 新证据|判定|
|---|---|---|
|#1638 UTF-16 BOM|UTF-8/UTF-8 BOM 对照及 UTF-16LE/BE XML/LoadVars 均与 FP20 记录一致|修复，PASS|
|#1639 导入 base|动态子 SWF 的库请求落到根 `/library.swf`，trace `origin=ROOT`|修复，PASS|
|#1640 imported clip action|local/imported 都运行 parent-handler，库帧脚本保留 library-frame|修复，PASS|
|#1665 引用重绑定|rename/parent 两例仍丢 saved target；no-rename/parent-only 两负控正常|仍分歧，2 FAIL / 2 PASS|
|#1666 unload/remove closure|卸载及移除后自由变量仍为 LOADER；scope-visible 显示容器删除与闭包差分可分离|仍分歧，2 FAIL|
|#1667 stroke 边界|横向/反向都是 `0111110`，FP `0111100`；竖向仍是匹配的 `0011110`|仍分歧，2 FAIL / 1 PASS|
|#1668 attachMovie|Explicit 可用、Missing 拒绝，但 Extra 仍 undefined|仍分歧，1 FAIL|
|#1669 loadBitmap|五种 import 组合仍与 FP20/35 的宽度可见性不同；local/missing 对照保留|仍分歧，5 FAIL|

没有为消除 FAIL 改写期望，也没有把这 18 个用例推算成游戏兼容率。
`corpus-final.json` 保存原始 trace/请求、input hash、tool hash、环境、首分歧和分类。退出码为 1 是已记录的语义差分。
FP20/35 记录是归档 oracle；本轮未在 Linux 重新运行合法 Flash。因原 oracle 通过 HTTP 收集，顺序可能重排；比较保留次数的多重集，不拿它裁决严格总事件序。
第二批 #1668 提及的 mixed-library attachSound 负控不在 8 个 ZIP 内，**本轮 NOT RUN**；未声称已经复跑，也未尝试通用 DFS 修复。

## R4：120 次正常生命周期与可区分 owner 负控

`lifecycle-final.json` 是主证据：两版本 × 三负载 × 有/无逐帧计时 = **12 个独立 OS 进程组**；每组 10 次创建、100 帧手动步进、正常 destroy。
负载包含静态 stroke、动态子 SWF load/unload/remove（scope-visible）、直接导入库（attach）。同一负载 hash、固定逻辑时间、禁用设备音频。

所有 120 个样本的生命周期检查 PASS：没有本轮 uncaught error，destroyed 为真，销毁后公开 `codegen.heldActions().held=0`。
负控故意保留三个活动实例，计数为 3；普通 destroy 后变成 0。因此观测器能区分活动输入 owner 和已释放输入。
这项通过**不消除** scope-visible/attach 的语义 FAIL，机器报告同时保留两种状态。

两版本编译器 WASM 高水位均保持 **1,376,256 bytes**。候选 scope-visible 在卸载子 SWF 后、销毁根之前记录 `held=1,copies=2`；销毁根后 `held=0,copies=2`。
这证明本切片中子 SWF 的编译器输入释放与仍可调用的 JS 闭包是不同 owner 问题。不能从 `lazyBlocks/unitsOf` 闭包捕获 bytes 推导全部输入永久钉死。

|无逐帧计时负控；每轮 100 帧＋创建/销毁|0.1.63 warm p50 / p95 ms|0.1.66 warm p50 / p95 ms|
|---|---:|---:|
|stroke|5.486 / 6.577|4.062 / 7.007|
|scope-visible|4.436 / 9.428|5.090 / 9.386|
|attach|5.367 / 69.638|3.850 / 6.028|

表格是本次云端小语料的墙钟记录，不能作为升级性能承诺。报告另存 logical p50/p95/p99、第一实例启动阶段、每轮 RSS/V8 heap/external/ArrayBuffer、native WASM 与编译器 owner。
十轮窗口中 RSS/V8 出现正斜率；没有强制 GC、context loss 或“立即回落”的处理，这些有限窗口数据**不足以归因泄漏**，也不能解释历史 2.71 的约 1.7 GB。
云端环境可能有并行任务，少量样本的尾延迟可受调度和自然 GC 影响。
Windows 进程树私有提交、GPU、PCM、真实设备音频、长时重复进出仍为 **NOT RUN**。主报告本地接续应使用相同输入/窗口，并将逻辑、呈现、回读和音频分开采样。

## R5：真实 Node / CPU 切片

`headless-final.json`：**13 PASS / 2 明确保留 FAIL / 0 BLOCKED**。

- 官方 `playInNode`、`manual:true`、`collectGarbage:false` 真实执行。ready 后 frames=0，step(3) 后 frames=3；CPU frame 实际产生 245,760 字节 RGBA，退出码 0。
- 低层 AVM1 scripting 建立填充与遮罩，真实 CPU drawer 像素在 mask 内为 `0xffff0000`、外为 0。PNG 已人工视检，出现红色被截半矩形及绿色设备文本。
- 无设备字体 provider 的负控：`missingDeviceText=true`、unsupported=1、textPixels=0；不把这幅不完整图片当通过。使用固定 @napi-rs/canvas 0.1.100 和本机 DejaVu Sans 后：missing=false、unsupported=0、textPixels=624。报告记录字体文件 hash。
- Hook 调 SWF 自有 `note` 函数，original 恰好执行一次；卸载 Hook 后不再观测；故意吞 original 的负控能检测 trace 缺失。destroy 后迟到 scripting 不执行。native `MovieClip.hitTest` 不是可 Hook 的 SWF 自有函数。
- Node AOT 与 JIT 读取同 hash SWF，trace 相同；AOT held/copies 为 0/0，JIT 为 1/1。严格浏览器 CSP 和全部动态依赖闭包由过场专项另验，本切片不代签。
- **FAIL：AVM1 Sound.loadSound** 调用后无 fetch、无 decode 工作；同一 host 上 XML.load 正控确实发请求。源码也仍是 empty native。CF7 现役已走原生 AudioBridge 的路径由主报告独立可达性审计，不能据这个合成 FAIL 泛化为现役 BGM 阻塞。
- **FAIL：storage.get 首次失败被吞**。getLocal 返回对象；随后 set 成功时 flush=true，40 字节被接受。失败锁存 provider 使非空 flush=false，字节保持 0。quota 也返回 false。RAM 新 VM 回读/clear 已运行，仅证明序列化和 provider 合同，**不证明浏览器或物理落盘**。

## 可复用范围与接续

可直接消费的产物：`tools/swf2es-consumer-qualification/` 的严格身份清册、下载器、Node/Chromium 差分 runner、独立进程生命周期 runner、CPU/Hook/存储/AOT 切片。
它们是过场/书架升版时随代码版本使用的校验工具；数据缓存和历史输出不入仓，避免主仓增长和许可误分发。
对 #297/#514 的净收益是同一真实 VM 的 CPU 帧/遮罩/字体缺失证据，可供与既有 FFDec 提取结果对照；没有重复造一个 FFDec 导出系统。

#497 后续可复用：两批多 SWF 共享库/closure 差分及 owner 测量，显式 storage 的失败语义，Node 字体与 drawer 要求，AOT 编译器身份。
旧作不能代替当前 CF7 的多库权限、asLoader 注入、XMLSocket/SocketHost、IME、原生合成与同步 Host 合同认证。
上述矩阵继续保持前置实验状态；本单没有启动 #497 第二期。

## 复跑与文件

命令见仓内 `tools/swf2es-consumer-qualification/README.md`。纯 Node 防误报/身份/路径单测 **5/5 PASS**。
关键本轮文件：`corpus-final.json`、`headless-final.json`、`lifecycle-final.json`、`upstream-identity.json`、`upstream-source-records.json`、两张 CPU PNG。
先前未隔离进程的探索结果单独保留为历史，不用它替代 final 报告。
