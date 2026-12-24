# swf2es 消费者资格语料

本目录是过场和书架后端升版时按需运行的回归入口。只消费固定清单中的公开合成语料，不读取游戏目录、商业章节或玩家存档。
`corpus-manifest.json` 锁定两批维护者公开复现归档、逐项 SWF/辅助资源/FP oracle 的 SHA-256；不把远端归档里的 runner 当作本地脚本执行。
缓存、报告、PNG 和 AOT 产物必须放仓库外。未新增 CI 定时任务、玩家遥测或正式发布门。

## 安装与复跑

要求 Node 22.18+、Python 3、可选的 Chromium/Edge。安装使用 lock 文件，不修改全局工具链。

```sh
cd tools/swf2es-consumer-qualification
npm ci --ignore-scripts --no-audit --no-fund
npm test
python prepare-corpus.py --cache /path/to/synthetic-cache
node corpus.mjs --cache /path/to/synthetic-cache --out /path/to/evidence/corpus-node.json
node corpus.mjs --cache /path/to/synthetic-cache --out /path/to/evidence/corpus-browser.json --engine chromium --browser /path/to/chromium
node lifecycle.mjs --cache /path/to/synthetic-cache --out /path/to/evidence/lifecycle.json
node headless.mjs --cache /path/to/synthetic-cache --out /path/to/evidence/headless.json
```

Windows 使用相同参数传入本机目录和 Edge 的完整路径。已有可用 Chromium 也可通过 `BROWSER_PATH` 指定。
首次准备只下载 manifest 中 8 个 ZIP；重复准备验证缓存身份。原始合成源及 FP runner 留在 ZIP 中，可在合法安装的 FP20/FP35 上独立复跑。
新 FP 结果另存，不覆盖已冻结的 oracle；原 runner 的说明以该 ZIP 的 README 为准。

退出码 `0` 表示该命令所验范围通过，`1` 表示存在 FAIL，`2` 表示环境/证据缺失。已知上游分歧仍输出 FAIL；没有“接受已知失败即转绿”的开关。
当前 0.1.66 仍有开放差分，`corpus` 与 `headless` 预期非零，维护者应读取逐项结果，不把命令成功启动视为兼容性通过。

## 证据边界

|入口|实际验证|不替代的验收|
|---|---|---|
|`corpus.mjs`|0.1.63/0.1.66，各 18 个合成用例；Node 或 Chromium；精确 trace/请求多重集，首分歧|旧作可玩、视听、Windows Host、重新执行的 Flash oracle|
|`lifecycle.mjs`|12 个独立进程组，各至少 10 轮；同 hash；正常 destroy；有/无逐帧采样；公开 codegen owner 计数和 WASM 高水位|Windows 私有提交、GPU、音频 PCM、长时泄漏结论、强制 GC 后的回收声明|
|`headless.mjs`|真实 Node manual step、CPU RGBA/PNG、遮罩、缺设备字体负控/实际 canvas provider、Hook 原函数调用/注销、Sound.loadSound 空桩、SharedObject 故障、最小 AOT|严格浏览器 CSP 全依赖闭包、商业资源、中文字体一致性、物理耐久写或真实设备音频|

历史 FP20/FP35 结果由 HTTP 收集，返回顺序不保证脚本执行顺序。因此对 trace 和请求做保留重复次数的多重集比较，并保留本轮原始顺序；不能据这些 oracle 裁决总事件时序。
追加具有时序权威的 oracle 后才能对该用例使用严格序列比较。缺 oracle 或 FP20/FP35 互相矛盾会阻止通过。

`headless` 的遮罩和文本在已运行的 AVM1 内通过当前发行版低层 scripting API 创建；图片由真实 CPU drawer 生成。
无字体 provider 的图片明确带 `missingDeviceText`，即使脚本能运行也不能算完整抽帧。可选 `@napi-rs/canvas` 固定版本用本机字体；PNG 不作为跨系统像素权威。
此工具使用合成 SWF 和隔离 RAM provider 检查 SharedObject 语义；生产书架必须另行验证 localStorage 的首次拒绝、配额、会话/账号隔离、崩溃与重启。

## 已知陷阱与升版规则

- `SharedObject.getLocal` 可能吞自定义 provider 的读取异常，随后写成功会得到 `flush=true`。仅让 `get` 抛异常不足以避免把读失败当成新档。生产 provider 必须锁存读失败并拒绝同会话后续写入/删除。
- 同步 provider 的 `set` 成功只是该 provider 接受写入；RAM、浏览器同步 API 和物理落盘是不同证据。空对象 `flush=true` 也可能没有调用任何 `set`。
- 0.1.66 的 AVM1 `Sound.loadSound` 是空 native。工具用同一 fetch host 的 XML 请求作正控，记录零音频请求；不能据此认定已经改走原生 AudioBridge 的 CF7 现役声音链必然受阻。
- `releaseActions` 释放的是编译器持有的输入；JS 闭包、ES 模块缓存、纹理和 PCM 有各自 owner。`memoryBytes` 的稳定高水位与 `heldActions=0` 可同时出现。有限窗口 RSS 斜率不等于泄漏。
- Hook 只接受 SWF 自有函数，不能将 native `MovieClip.hitTest` 当成可 Hook 的对象。观测需 opt-in，并保留不挂 Hook 的对照。
- CLI 的 `manifest.compiler.version` 在本次实际 0.1.66 npm 包中为 `0.0.0`；认定身份应同时绑定包锁、compiler identity、输入 hash，不能以该占位字段证明版本。

升级时先冻结新的 npm integrity/tag/实际发行依赖，再显式更新候选依赖与 manifest 版本。更新测试时保留正负控、原始参考和首分歧，禁止按新结果重写 FP 预期来消灭 FAIL。
档案内没有单独 LICENSE；它们是项目维护者公开用于兼容性复现的合成资源。本仓只存下载身份和 runner，不重新分发原档案内容。实际使用的 npm 包许可证与锁文件随资格报告归档。
