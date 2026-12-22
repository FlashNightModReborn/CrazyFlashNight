# #545 同层静态前景缓存候选

这是默认关闭的 AS2 `cacheAsBitmap` 实验。它在原 MovieClip 上请求缓存，保留原 parent、depth、alpha、visible、颜色变换和后续 Flash 合成顺序。它没有 native 前景交接，也不能由 `cacheAsBitmap === true` 推导出实际位图分配成功或源帧节省时间。

## 已限定的消费者

运行时数据真源是 `data/environment/foreground/retained-cache.json`。没有逐图生成的 AS2 policy；已有通用模块发布后，后续同类消费者只修改资源与 JSON，重新启动隔离内容副本即可。

| 资源批次 | exact identity | 准入理由与边界 |
| --- | --- | --- |
| 首批 | CF6 A03、A04、A05 × historical/type61，共 6 项 | 独立静态纯矢量吊灯，源首帧与全部 sprite 为单帧；保留 `gameworld.效果` 下原 holder/art 层级 |
| 第二批 | `地图-军阀基地` 的 `门左沙袋2/3`、`门右沙袋2/3`，共 4 项 | 已审计纯矢量 XFL 闭包；仅世界直接子级、实际声明和 finalized owner 均为 `Foreground` |
| 不准入 | 同图 `门左沙袋1`、`门右沙袋1` | 实际 `WorldY`；相同库符号不等于相同消费者语义 |
| 不准入 | CF6 A10/A13、电梯滚动/遮罩、动态/交互/未知语义、未配置场景 | 单帧和正面积本身不能证明可缓存；所有目标必须命中完整身份 |

CF6 第一份 SVG 使用 A03 作为已审计几何真源；A04/A05 复用同一 normalized SWF content hash。不同 SVG 文档元数据不要求同字节。第二批只增 JSON 资产与消费者项，运行时没有军阀地图名、沙袋名字或场景专用分支。

[本机 T5 实测与复跑](../../../docs/reports/CFN-545/LOCAL_T5.md) 已覆盖两路线的 A03–A05 和军阀固定沙袋。开关仍默认关闭。下文的云端证据边界保留供查阅。

## 实际开关

普通隔离槽可在现有作弊码输入入口执行以下两条命令。

```text
#set:cheatFlags.retainedForegroundCache=true
#set:cheatFlags.retainedForegroundCache=false
```

开关仅在已经通过现有隔离启动/测试流程使用 `cf7_agent_` 前缀存档槽的会话生效。不要通过改 `_root.savePath` 把正在使用的真实存档会话伪装成隔离环境。`cheatFlags` 是已有的内存容器，不新增持久化设置或 `_root` 测试命令。

进入《毒刺行动》时，当前档会切换到派生的 `bookrun_` 槽。先在隔离候选中启用 `CF7_AGENT_TEST_ASSIST=1`，由已绑定的 AgentHarness 使用 `world_act` 的 `retained_cache` 动作。`expectedSlot` 为原测试槽，`currentSlot` 必须是读回并核对来源后的当前槽。传入布尔 `enabled` 切换，省略时只读。控制器拒绝普通运行时、未授权助测和错槽。AS2 再核对来源、路线、活动状态和当前运行对象，离开书或断开绑定即回收该次授权。不要为测试修改存档路径。

回执中 `active` 为仍在管理的实例数，`clips` 给出实例深度、策略、缓存和所属记录。CF6 自动读前景层。普通地图可用 `instances` 指定至多 16 个直接子实例，含负对照。读回名单不参与准入。军阀门口应检查左右沙袋 1、2、3 共六个实例，只有 2 和 3 可以命中。切换前后应同时复查深度、旧值和 `accepted/restored`。`nativeTakeovers` 始终为 0。

启动和普通档默认关闭。关闭态的 update 路径只有 SceneManager 的两项 guard 读取；既有 loaded/finalize/teardown hook 有固定调用成本，teardown 在普通身份对象上写一枚本模块封存标记，没有配置请求、对象扫描、轮询、计时器或新 MovieClip 时钟。有效开关首次开启时，`BaseJSONLoader` 使用完整 `JSON` 解析器异步加载。沙袋声明含转义引号，`LiteJSON` 会破坏该配置。配置未就绪或失败期间维持原矢量层。一次失败不会每帧重试，需要显式关/开重试。已加载的有效配置在本进程内复用；改 JSON 后重启隔离内容副本。

`#set` 改 flag 后，由下一次现有 `SceneManager.update()` 完成启停。当前 `ServerManager` 的 `frameUpdate` 和 `通信_fs_帧计时器.as` 的 SceneManager 调用在游戏逻辑暂停期间仍运行，所以普通游戏暂停中下一 Flash 帧会恢复旧缓存值；如果 Flash 播放器本身完全停帧，恢复要等它继续更新。组件调用 `StaticForegroundCache.setEnabled(false)` 会同步恢复，不依赖下一帧。

要在真实游戏启用，隔离内容副本必须带本次更新后的 AS2 模块，以及 `data/environment/foreground/retained-cache.json` 和原有地图资源。三包须从同一份源码成套发布。`config/build/runtime-inputs.v2.json` 的 native payload 不覆盖这份 AS2 游戏数据文件，不能把 Host 重建当成安装此配置的步骤。

## 准入和生命周期

离线 `check.cjs` 验证 schema、来源 hash、SVG/XFL 闭包、真实地图实例矩阵、CF6 route/layer 和 normalized SWF hash。hash 的文本规范化只有 CRLF → LF；SWF 规范化只去掉顶层 Metadata，保持与现有前景工具一致。缺文件、漂移、未知配置字段、非有限数值或未锁定子符号均失败。

`authored.declarationEvidence` 锁定完整地图脚本文件 hash 和一条已审阅的声明语句。检查器确认语句在去注释后的脚本中恰好出现一次、包含该实例与 `"Foreground"`，并验证 exact named instance 的符号闭包和矩阵。它不会执行语句，也不会凭函数名推断语义。新地图的声明 helper 仍需人工审阅；运行时再要求真实 `__worldDepthDeclaration.policy`、`__dmOwner.policy`、`owner.intent.ready` 三者一致。现有 schema 覆盖 `flashswf/levels/<scene>/LIBRARY/<scene>.xml` 的 authored 直接子级；其他地图组织/动态生成模式要先扩充审计，不能宣称任意地图自动支持。

运行时读取配置中的来源凭据并验证其结构，不在游戏里重新读取、hash SVG/XFL/SWF。来源完整性由离线校验与审阅后的同一资源批次保证。运行时又检查实际帧状态和 live 来源身份：

- CF6 hook 在原 `onLoadInit` 完成原 ticket/row ready、原 pending 递减、变换和 `stop()` 后才发 offer。候选不制造 ready，不改 pending。还要求唯一原 load entry ready、remaining 为 0、target/row 对应、`mc._url` 实际后缀等于配置 URL。
- CF6 的 route、map、layerId、URL、source depth、源坐标、assetScale 都精确匹配；holder 的实际 twip 坐标和局部矩阵、art 的实际局部矩阵再核对。只接受无额外语义字段的普通 foreground spec。
- authored hook 在 `SceneManager.finalizeDepth()` 的固定层放置成功后运行。异步 JSON 就绪或重新启用时只遍历配置项，按 scene/instance 定位，不扫描整个世界。
- `_currentframe`、`_totalframes`、`_framesloaded` 必须是真实的 `1/1/1`；不接受帧回调、交互回调、filters 或非 normal blendMode。画面上原本已设置 true 的 cache 不归此候选所有，关闭时也不清除。
- 每份 lease 保存独立普通对象 world generation、当前 clip 上的独立 token、parent、depth、实例名、旧 cache 值、配置与原 load row/session。旧 MovieClip 同路径复指时，旧 lease 不能覆盖新实例的 cache。
- 原 world/Cf6 teardown hook 同步释放其 lease，并在普通 world identity/session 对象上设置本模块的 `__retainedForegroundCacheRetired` 标记。未清除的旧 world 指针、迟到 JSON callback 或显式旧 offer 都不能重新准入；新生命期必须拥有新的普通身份对象。不维护会持续增长的退休记录表。失效 source row、矩阵、owner、回调或预算由现有 update 的轮转校验释放。每次 update 最多核 2 项，最多 16 份 lease，最坏 8 次 update 发现单项漂移。metadata 检查只针对这 2 项，不逐帧遍历配置表。
- 宽、高分别小于 4096，面积小于 4,194,304，是本实验自行选定的内存/画质预算，在准入及存续期间都检查。它不是 Flash Player 20 的通用硬上限。实际内存、缓存是否反复重建及像素质量仍需原生测量。

场景相机和上层光照继续由原 Flash 树传播。本候选不新增颜色、光源、交互、暂停或 native ready 权威。失败只恢复自己保存的 cache 值；检测到 foreign marker 或当前 cache 已被其他代码改成 false 时不写回 foreign 状态。

## 可复现校验

在仓库根目录：

```bash
node tools/map-foreground/cache/check.cjs --check
node --test tools/map-foreground/cache/test.cjs tools/map-foreground/test-retained-order.cjs
python tools/cf6-map-runtime/install-as2.py --check
python tools/build-asloader-modules.py --check-projects
```

`oracle.cjs` 从实际 `StaticForegroundCache.as` 去除 AS2 声明后执行类体，测试 schema、真实消费者选择、异步迟到/乱序 callback、配置失败、启停、旧值、来源/预算漂移及 Object 层面的 owner 护栏。它不模拟 AVM1 路径复指、原生栅格缓存分配或 GPU。`loadProductionClass()` 导出 `{api, requests, root, source}`；`api` 是生产方法体，`cf6Fixture(env, consumer)` 提供明确标注的 Object fixture。

当前最终资源批次有 21 个 cache 测试，覆盖 6 条 CF6 与 4 条 authored 正例、2 条相邻 WorldY 负例、退场期间迟到 callback/旧 offer；另有独立顺序/受保护消费者测试。首批未带 authored 数据时，该正例测试明确 skip，不把空循环记为通过。

本次固定基线 `f636aa1d0af6e479d1ec9a8786e75f72ff9eb2e3` 的 `Cf6MapMechanism.as.txt` 比现役生产 `.as` 落后，直接安装旧模板会回退已有入场/暂停/room-ready 治理。先以该基线生产 `.as` 同步模板，再添加 loaded/teardown 两行 hook；生产 `.as` 相对基线只允许这两行新增。模板同步与缓存功能应分开审阅，不能反向把旧模板当作当前生产权威。

CI 所需实际输入：

- `tools/map-foreground/cache/{check,oracle,test}.cjs`、`tools/fontctl/lib/xml.js`、生产 `StaticForegroundCache.as`。
- `data/environment/foreground/retained-cache.json` 与两份 `data/stages/books/cf6-{sting,type61}.runtime.json`。
- A03 的 `foreground-1727.svg`，`flashswf/backgrounds/cf6/CF6_A0{3,4,5}_foreground.swf`。
- `flashswf/levels/地图-军阀基地/LIBRARY/{地图-军阀基地.xml,素材/沙袋堆.xml,素材/沙袋.xml}`。

### Windows / CS6 focused suite

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-static-foreground-cache-tests.ps1 -SkipCompile
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-static-foreground-cache-tests.ps1
```

runner 复用现有 `scripts/test-runners/run-focused-testloader.ps1` 的 scratch 事务、编译 lease 和 trace 唯一 runId 合同，使用独立 template，不要求人工改 `TestLoader.as`。`-SkipCompile` 仅验证 runner/template/source，不是原生通过。它不增加全局 runner 例外或 read-only-host 白名单。

生产 `PathManager` 当前默认认可 `resources/`、`CrazyFlashNight/`、`flashNight/` 资源根；完整本机 checkout 应位于现有认可的目录环境，且具备原 A03 SWF 与 JSON。缺资源/无效根目录应失败，不在测试里伪造加载完成或覆写路径管理器。

`StaticForegroundCacheTest` 的正常路径要求 **32 passed / 0 failed**：真实 A03 `MovieClipLoader/onLoadInit`、原生帧事实、生产缓存读回与恢复、实际同路径 art/world 替换，并显式证明旧 MC 引用读到了新 token/generation。另一组简单红/蓝几何直接切换原生 `cacheAsBitmap` 属性，检查同层 sibling 像素顺序；这是独立合成夹具，不冒充 A03 原画截图，也不让合成夹具绕过生产实际 URL 护栏。

本次 Linux/Node 执行环境没有运行 CS6 suite。32 是待运行的断言目标，不是已获得的原生通过记录。异步配置乱序/迟到已有 Node 验证；真实 AVM1 网络/文件延迟乱序仍属于本机待测项。

## 本机真实场景旅程与收益裁决

在同一隔离槽、同一角色/敌人种子、同一分辨率/画质/相机设置下做 A（关闭）→B（开启）→B→A，保留每段 source-frame 指标和 WGC 捕获。检查 CF6 六条入口与军阀四组正例，再检查两组 WorldY、原始 92 式、无配置练习场与既有四个 optional 场景。后者必须始终没有本候选 lease。

每个正例要覆盖：进场加载未完成、ready 后开启、游戏暂停中关/开、相机平移/缩放、已有暗化/光照、角色与半透明弹道/枪火交叠、离场/复入、相同路径重建、配置缺失与恢复。对比 cache true 读回、实际旧值恢复、外层颜色传播、像素边界以及源帧时间。若父变换/光照使位图频繁重建，收益可能消失甚至回退。

只有这些原生证据齐全后，才能判断是否提升为默认行为。当前交付只证明来源与消费者选择合同、同层可执行代码和失败恢复设计；不声称 GPU 已减负、源帧下降、缓存已经真正分配或整个 #545 已达到默认推广门槛。
