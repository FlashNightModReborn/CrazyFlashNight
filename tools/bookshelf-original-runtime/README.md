# 原版书架 swf2es 0.1.66 候选

默认 Ruffle 保留；CF1 中文使用公开资产的静态 AOT，显式 opt-in、未获完整玩家认证。CF2–6 生产 swf2es 明确拒绝。此包与 stage-motion 独立；五文件闭包由 Host 固定白名单消费，不扩大 prepare/release 或 CSP。

## 构建与定向检查

```sh
npm ci --ignore-scripts --no-audit --no-fund
node build.mjs
node build.mjs --check
node verify.mjs
node ../../tools/test-bookshelf-original.js
node test-storage.mjs
node test-lifecycle.mjs
node test-wrapper-loading.mjs
node test-private-aot.mjs
node test-browser.mjs --browser=<real-browser> --out=<private-evidence>/browser
node test-browser-lifecycle.mjs --browser=<real-browser> --out=<private-evidence>/input
node test-browser-storage.mjs --browser=<real-browser> --out=<private-evidence>/storage
```

`verify.mjs` 只依赖 Node 内建模块，是生产 policy 的无 npm 校验门；build/check 才需要安装包。build 校验公开 CF1 的固定 SHA-256、全部 195 action block 和所有 swf2es 包 0.1.66；产物、源输入、许可证、版本、锁文件与 Host 资源集合必须精确一致。生成物中不允许额外文件。实际 strict CSP 下缺 AOT、存储不可用、加载中失焦均为负控，不能通过浮动 CDN 或动态编译降级。

browser 测试使用真实 Chromium，生产 wrapper/controller/CSP 加模拟内容租约。input 测试直接使用同一生产 mount 与实际 AVM1，观察持有键在真实焦点移出、pause、无 keyup 的 dispose 后归零。storage 使用生产 provider、合成字节与独立持久 Chromium profile，关闭浏览器再重启读取，明确不证明断电 fsync 或真实商业原作存档。`test-lifecycle` 和 `test-wrapper-loading` 注入失效 owner 与受控异步边界，不替代真实玩家测试。

共享软件 GPU 的云端测试必须使用任务级 flock 串行；这些运行的加载耗时仅作诊断，不作为后端性能净收益结论。不得增加 disable-web-security、bypassCSP、unsafe-eval 或强制 GC/loseContext。

## Windows、商业本机资产与回退

运行 [run-windows-qualification.ps1](run-windows-qualification.ps1)，参数 `-EvidenceRoot <新的仓库外目录> -BrowserPath <实际Edge路径>`；本机已有合法合集时增加 `-CollectionRoot <安装目录> -AcknowledgeLocalLicense`。入口复用 production Host/native handler 专项、隔离 profile，并为 11 变体/后端输出结果。fixture admission 不是正式 Steam 或完整玩家资格。

`private-aot.mjs --variant=all --collection-root=<本机安装> --out=<仓库和安装目录外绝对私有路径> --ack-local-license` 仅做本机私有编译/成本评估，商业变体只允许 Windows；固定 Host hash，不运行 projector、不落盘 SWF。报告绑定实际安装 codegen/format/player 版本、lock/integrity、codegen JS/WASM hash。派生 `.mjs` 也是商业资产，禁止上传、入仓、随包分发；本入口不会启用商业生产后端。

逐章矩阵见 [qualification-matrix.json](qualification-matrix.json)，详细真实 Host/账号/DLC/撤销/进度/输入/音频步骤见 [书架接入文档](../../docs/bookshelf-series-integration.md#可执行本地接续与真实-host-验收)。CF1 云端进入教程并移动不等于完整战斗或 Windows 资格；任何 NOT RUN/BLOCKED 保持原标记。

回退只需选择原版 Ruffle；候选 swf2es 不迁移/删除 Ruffle 原件。源码回退时连同本包、生成物、Host 五文件白名单、Web 选择器、合同描述与发布闭包一起回到冻结基线；不要手改生成物或复制另一消费者的包。当前候选不替换 CF7 FP20，不启动 #497 第二期，也不改变 BGM lease/剧情/奖励权威。
