# #497 可直接消费的前置结果

本表以 `2065e89fcb9cc604909cf5cbd7c1443b0edd8b40` 为 CF7 源码基线。
这是 #526 的隔离消费者研究，没有启动 #497 第二期，也没有替换 FP20、修改主协议或 GPU 合成路线。

## 问题矩阵

|能力|本轮真实证据|当前裁决|下一项最小实验与通过标准|
|---|---|---|---|
|多 SWF / 相对 base / 导入库|Node 与 Chromium 的 #1639/#1640 合成语料在 0.1.66 修复；#1665/#1666/#1668/#1669 仍分歧|已知 FAIL；不能用单体 CF1 代签多库 CF7|复用 corpus，并增加 resident/shared/boot 三个小 SWF；先用合法 CS6/FP20 建 oracle，再测从属 root、显式导入与 closure，避免直接搬现役整包|
|asLoader 注入 / closure / 名称重绑定|保存 target 的 rename/parent 对照、卸载后自由变量已有反例|NO-GO 主运行时资格|根/子/共享库分别声明同名函数和变量；在 load/unload/remove、重命名后断言所有访问路径；逐项保留首分歧|
|XMLSocket / SocketHost / Host 精确对端|没有把网页 TCP 代理接入 CF7；当前握手与超时源码测试另行复跑|NOT RUN 新 VM 真实协议|仅隔离 loopback 假服务，固定协议和端点，运行握手、代际失效、重复回包、断线；与现役 Host 身份/权威合同逐项对应，不新增裸 TCP 桥|
|SharedObject|真实 VM 吞 provider.get 异常；后续可写出 40 B 并 flush=true；候选 provider 对故障锁存|同步 provider 合同可复用；物理耐久 NOT RUN|在独立 WebView2 user-data 下测 quota、突然终止、重启和旧 writer；CF7 正式存档权威保留，不把浏览器 SOL 自动转换成主存档|
|输入 / IME|CF1 候选真实 DOM 和 AVM 键状态试验；Host 原作许可/资源/精确 session 用真实 C# 类测试|CF1 局部支持；CF7 输入资格未获证|窗口失焦/激活、Alt-Tab、组合键、文本与中文 IME、overlay 遮挡、Host 撤销；Windows 自动化与人工录屏核对，不以 window.blur 替代释放权威|
|绘制 / 遮罩 / 设备字体|真实 Node CPU drawer 有 mask RGBA；缺字体 provider 负控报告 missingDeviceText；本机字体 provider 实际出字|离线抽帧切片 GO；跨平台像素资格 CONDITIONAL|复用 #297/#514 资产身份，对相同关键帧分别记录 CPU/FP/浏览器；保留抗锯齿容差与中文字体来源，不吞 unsupported|
|透明 / 原生合成 / alpha / readPixels|现役 17 部过场候选使用既有回读及 Host 路由；浏览器软件 GL 与真 Windows 有平台差异|仅消费者资格，未解阻 #124/#116|Windows 测预乘 alpha、阴影、world compositor、共享 buffer、前后场/对白以及首触发；单列 readPixels 墙钟与吞吐，不套用上游 BitmapData 优化结论|
|内存 owner|12 个独立 Node 进程组 × 10 轮，销毁后 heldActions=0；WASM 高水位稳定；RSS/heap 有有限窗口正斜率|不能归因历史 1.7 GB；不引入强制 GC/进程轮换|相同轨迹十轮+长会话，分别测 private commit、V8、WASM、GPU、PCM；再根据持续斜率定位 owner|
|AOT / JIT|Node 相同 SWF AOT/JIT trace 一致；生产 CF1 可用固定 AOT；过场另验 17 片及 builtin/playerglobal|按消费者选择；不强制统一|精确 module miss/动态库负控；验证命中与 strict CSP，不用 CLI compiler.version=0.0.0 做身份依据|

## 当前声音链的可达性审计

本轮确认了实际启动链，而不只搜索 `loadSound`：

1. `scripts/asLoaderManifest/frame2.as` 实际 include `scripts/引擎/引擎_lsy_声音系统.as`；已生成定义入口亦保留该 include。
2. 引擎脚本顶层执行 `AudioBridge.init()` 与 `new SoundEffectManager()`，把 `_root.播放音效` 接到现役 manager。
3. 关卡加载消费者调用 `playBGMWithSource` / album / sequence；子弹消费者调用播放音效。manager 的有效 `playSound` 与 `playBGM` 调用 `AudioBridge`。
4. `AudioBridge` 通过现役 `ServerManager.sendTaskToNode("audio", ...)` 将 BGM 请求送至 Host `AudioTask`，由现役 facade 派发。请求身份、音频 session 与顺序不在本轮改写。
5. 引擎文件里的旧 `soundManager.*.loadMovie` 位于块注释中。不能将它作为当前主 BGM 的实际路径。

因此，v0.1.66 的 AVM1 `Sound.loadSound` 空桩是**真实上游功能缺口**，但这项证据不推出当前 CF7 已转交 Native AudioBridge 的 BGM 必然受阻。
这也不证明所有历史 XFL/独立原作音频已迁移：商业 CF2–6、未进入本轮合法资源范围的嵌入脚本，必须逐项实播。

上游空桩复跑入口：`tools/swf2es-consumer-qualification/headless.mjs`。
它以同一个显式 fetch host 上的 XML 请求作正控，Sound.loadSound 调用仍为零请求；结果保留 FAIL。
候选不会为消除这项 FAIL 引入通用宿主对象、额外网络权限或并行音频权威。

## 可复用净收益与不继续的方向

Node 语料、真实 CPU 帧、Hook 原函数/注销负控、输入 hash 和编译器 owner 观测可以直接用于 CI/AI 诊断及 #514 对照。
工具保持 opt-in，缓存和结果在仓库外，无后台遥测。没有重复开发 FFDec 导出器，也没有建立长期 swf2es fork。
需要的上游能力是明确的 storage 读失败语义、稳定编译器身份，以及公共音量/暂停与生命周期诊断 API；沟通材料只交草稿，由维护者决定发送。
