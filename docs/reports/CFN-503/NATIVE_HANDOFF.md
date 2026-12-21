# CFN-503｜开发机原生接手

**当前仅完成 A。本文命令供已获 B 授权的开发机执行；本包不授予 B/C 权限。原生编译、FP20 行为、正式入口和玩家事故都未由云端代签。**

主入口：[tools/run-native.ps1](tools/run-native.ps1)。先 micro smoke，成功后分别考虑 production 和 gear；任何一条环境失败只短路相应目标，不清除原始证据，不阻断无依赖的另一条研究。
研究分支应保持独立、Draft；不合并 main、不启动发布、不修改生产输入、不触碰真实存档。

## 1. 一次预检

1. 在**已获授权**的 Windows 开发机检出本研究候选。冻结生产源 commit 是 `f568eaab27699bedbab6d2900ec5be61c3264739`，tree 是 `8ee6707c589da01860282f8843ce1f5a7ff46956`。研究 commit 可包含本目录新增；`baseline_guard` 拒绝此目录之外任何相对冻结树的生产改动。不要改常量以忽略基线漂移。
2. 使用现役 `scripts/compile_test.ps1` 和已配置的真实 Flash CS6 GUI。必须有 Python 3.10+、Node、Git。先 `research.py check`；本工具不安装编译器、不修计划任务绑定、不夺取他人工作区。
3. 明确指定**真实 FP20 独立播放器**的现有完整路径。CS6 TestMovie、MockMovieClip、swf2es、其他 Flash 版本均不能代签。真实版本/host 由 SWF 内 `System.capabilities` 回传，并与实际 EXE、编译器、目标 SWF 和源码身份一起记录。
4. production/gear 另需 `things0.swf` 与 `things.swf`。已有二进制必须补源→产物证据；不能因为文件可加载就认作当前冻结 XFL。micro 无此依赖。需要重建 RSL 时只在隔离目录生成，见第 4 节。
5. 默认 SWF 是 local filesystem 模式；loopback 收集依赖该开发环境**已经合法配置**的播放器本地信任。runner 不写全局 trust、不改变安全策略。若本地安全沙箱阻断 XMLSocket，本次记环境 INCONCLUSIVE，保留报告，按已有开发机规范处理；不得删除安全检查或宣称实验没复现。

## 2. 最短接手命令

在仓库根目录设置实际已有的播放器路径与 B 授权引用；占位值必须替换。`AuthorizationReference` 只是记录已有授权，不会产生授权。

```powershell
$cfn503Repo = (Get-Location).Path
$cfn503Player = '已获准使用的 FP20 独立播放器完整路径'
$cfn503B = '已有 B 阶段授权的消息或工单引用'
$cfn503Run = Join-Path $cfn503Repo ('tmp/cfn-503/micro-smoke-' + [Guid]::NewGuid().ToString('N'))
& .\docs\reports\CFN-503\tools\run-native.ps1 `
  -RepoRoot $cfn503Repo -PlayerPath $cfn503Player -AuthorizationReference $cfn503B `
  -Lane micro -Scope smoke -OutputDirectory $cfn503Run
```

这一条入口会生成全新隔离 XFL → 按现役机器锁/排队编译 → 在持锁期间保存诊断副本 → 核对真实 0/0、目标及新鲜产物 → 启动指定的独立播放器 → 有界采集 → 核对运行前后身份 → 生成 `analysis.json`。
只控制本轮 `Popen` 创建的播放器句柄；不会枚举/关闭他人的播放器或 CS6。输出目录存在即拒绝复用。

查看计划与完整集合：

```powershell
python -X utf8 -B .\docs\reports\CFN-503\tools\research.py --repo $cfn503Repo plan
# 使用同一入口改 -Lane production / gear，及全新的 -OutputDirectory。
# smoke 全部环境就绪后，再按需改 -Scope full；P0 可选 -Scope p0。
```

| 目标 | smoke / full | 编译与资源闭包 | 原生刺激 |
|---|---:|---|---|
| micro | 24 / 62 | 独立 XFL + 4 个测试 linkage + 研究类，不载入游戏 RSL | E01–E04 的静态 placement、同名/异名、重建、普通 token、五类交接及 script/load/enterFrame/interval |
| production | 6 / 46 | 隔离原生 host + things0 + things；实际路由/空中类及函数 | E05/E06；full 增 E08/E09。控制顺序与真实时间轮分别标注 |
| gear | 2 / 22 | 隔离原生 host + 相同两个 RSL；真实装备事务和刷新、真实枪初始化 | E07 的完整事务与刻意裸边界、站走、换装、卸枪、双枪降级 |

每个目标一次选择只编译一个 SWF。环境健康且确定需要全部信息时可直接 full，避免 smoke 后再编同一目标。不得在某个 linkage/初始化已失败时无意义地重复全部目标。

`-BehaviorTimeoutSeconds` 默认 300；编译目标超时 600 秒，现役锁等待 300 秒。锁的总等待与编译预算是有界的；不把超时改成无限重试。E06 自然结束组等待真实 `RoutingLifecycle.completeAnimation`，再观察 3 帧，75 帧内未到达则 INCONCLUSIVE。不是用固定 5 帧强行跳过小跳末帧。

## 3. 结果落点与解释

每个全新 run 目录中：

| 文件 / 目录 | 用途 |
|---|---|
| `identity.json`、`cases.json`、`manifest.json` | run/build、候选 source commit、冻结 baseline/tree、fixture/tool digest、精确用例及生成文件清单 |
| `micro/` 或 `host/`、`classes/`、`Entry.as` | 实际独立编译输入；全部 AS2 为单 BOM |
| `evidence/compile-receipt.json` | preparation mutex 内编译目标、前后 compiler diagnostics 身份、新鲜性、真实编译器与 SWF 指纹 |
| `evidence/compiler_errors.txt`、compile stdout/stderr、function sizes | 首个编译诊断与只读函数长度门；不使用“上次留下的 0/0” |
| `raw-native.json` | 仅本轮 nonce/run 的实际 FP20 回传；测量过程中缓冲，suite 结束后一次编码发送 |
| `receipt.json` | 编译器/播放器/资源/源码/生成输入运行前后核验；异常首因与清理次因分开记录 |
| `analysis.json` | 身份资格、逐 case 采集状态与逐事实陈述结果；不会写生产文件 |

原始 schema 见 [native-result.schema.json](native-result.schema.json)。`phase` 是探针位置标签，不冒充 VM 内部 dispatch gate；真实执行顺序以 `sequence` 与 frame/回调记录结合判断。
micro 的未知动态 ID、旧引用、名称/槽位/父链与两色矩形必须并看。production 的 body 枚举仅是下界，像素覆盖率也不是物理删除证明。

| 状态 | 精确含义 |
|---|---|
| case `PASS` | 该刺激和规定观测窗口完成；不表示任何架构假设成立 |
| fact `PASS` | 该**明确陈述**在其要求的正反控与实际事件中成立；仍受原生身份资格限制 |
| fact `FAIL` | 完整观测反对该陈述，例如本窗口未见所述越权；不等于证明所有相位永远安全 |
| `INCONCLUSIVE` | 缺身份/资源/事件/对照/有效 phase，或夹具异常；不可当作假设被证伪 |
| `SKIPPED` | 明确未执行且说明原因；不能替代任何必要门 |

测试期 `skillStart/End`、射击初始化、完整换装、物理积分等保留各自证据域。gear 的裸 validator 变体是诊断对照；只有它失配而真实事务正常时不能据此触发生产 GEAR 修复。
手工重放旧 unload 证明闭包的写权风险，**不证明自然 unload 在该时刻一定派发**。时序必须由 E04 和真实 dispatch 组独立确认。

## 4. 真实资源来源与最低编译代价

优先复用已有、可绑定冻结源码的 RSL 编译回执。至少需要：源 commit/tree、实际目标路径、真实 CS6 0/0 日志、输出 SHA-256、相关依赖/编译配置。`things0.swf` 的时间戳或文件名不构成 source→binary 证明。

若已有资源身份不明，由已获 B 授权的 Agent 把相应 XFL/库及必须的 include 复制到 `repo/tmp/cfn-503/` 下的独立资源构建目录，保持源内容和依赖可追溯，只改隔离副本的输出位置，并沿现役 CS6 入口编译。不得覆盖仓库正式 `flashswf/arts/*.swf`。
可选 `-ResourceMapPath` / `research.py ... --resources` 读取该隔离目录内的 JSON：

```json
{
  "schema_version": 1,
  "baseline_commit": "f568eaab27699bedbab6d2900ec5be61c3264739",
  "resources": {
    "flashswf/arts/things0.swf": {
      "path": "tmp/cfn-503/实际隔离目录/things0.swf",
      "sha256": "实际 SHA-256"
    },
    "flashswf/arts/things.swf": {
      "path": "tmp/cfn-503/实际隔离目录/things.swf",
      "sha256": "实际 SHA-256"
    }
  }
}
```

资源键只接受现有两个 RSL 的非空子集，未覆盖键仍只读原仓库资源；相对路径以仓库根为基准。输入实际路径与 map 均须在此仓库 `tmp/cfn-503/` 内，哈希必须匹配。host 将导入路径指向隔离产物，map 副本纳入生成输入清单。没有 map 时只读现有仓库 RSL。
这个 map 解决加载位置，**不签 source 资格**；仍需下面的 `RSL_SOURCE_BINDING`。基线漂移时先核对受影响源码/消费端并重新建立证据，不能把旧资源混入新 case。

## 5. 原生结果驱动的施工选择

收齐需要的完整目标后，不手改 `analysis.json`；从原始 run 重新分析：

```powershell
python -X utf8 -B .\docs\reports\CFN-503\tools\research.py --repo $cfn503Repo decide `
  --runs '实际micro完整run目录' '实际production完整run目录' '实际gear完整run目录' `
  --attestations '包含实际原生审阅的JSON路径' `
  --output '实际证据目录\decision.json'
```

只选择实际完成的独立目标也可以；缺少的路线保持 BLOCKED。`decide` 对所有输入重新核验身份、规范 case 集、六事件顺序、各事实正反控、所有依赖资源版本及互相矛盾的结果。

需要人工/Agent 原生审阅的观察不能由几个布尔字段代签。按 [native-review.schema.json](native-review.schema.json) 提交：

- 顶层 baseline/tree/fixture digest；每项 `gate_id` 的实际 run IDs、明确 observation 与相对路径+SHA-256 的证据附件。
- `RSL_SOURCE_BINDING` 必须覆盖本轮所有依赖资源的原生 run；同逻辑资源不同二进制不能互相覆盖。额外列 `resource_bindings` 中逻辑路径、binary hash、冻结 source commit 和真实 compiler 0/0，附件给出实际编译/源依赖证明。
- 其他 gate 的问题与必要观测以 [decision-table.json](decision-table.json) 的 `native_review_requirements` 为准。E08 采集成功仍须审查拒绝/失败/重入及同步回执是否保持合同；E09 全场景/完整暂停/订阅与 GC 由外部回归覆盖。

这些哈希防止误混 run 和归档字节漂移，不是签名或可信执行证明；证据附件内容仍要真实、可复跑。缺结果、错身份、未知语义不得通过手写 PASS 绕过。

| 裁决输出 | 下一步 |
|---|---|
| `BLOCKED` | 保留缺项/反例，补所需独立证据；不升级重构规模 |
| `ELIGIBLE_FOR_SEPARATELY_AUTHORIZED_IMPLEMENTATION` | 仅该行最小文件/调用闭包可进入后续 C；必须已另获 C 授权，并执行该行 postpatch gates |
| `REVIEW_REQUIRED` | 稳定宿主、未知世界对象、重大拓扑或新承重反例回交维护者/Pro；其他独立可证分支不受牵连 |

`production_authorized` 与 `production_ready` 永远为 false。选择实施路线不等于生产实现已经通过。C 的实际候选须另绑定 commit/产物，执行 [REGRESSION_GATES.md](REGRESSION_GATES.md)，再补实际正常操作与事故路径回访；不能把冻结 B 回执搬作修复后通过证据。B runner 默认拒绝生产 diff；C 的新测试上下文必须明确列出已授权改动与新 source 身份，保留 B 对照，不静默改冻结常量。

## 6. 失败首因、归档及停止点

- **准备/身份失败：** 保留 `receipt.first_error`。错误的平台、缺播放器、缺资源、source drift、非空输出目录均不能通过重用旧 SWF 继续。
- **CS6 编译失败/超时：** 先看锁内 `compile-receipt.json` 和第一份 diagnostics。只修测试夹具自身明确错误，创建新 run，重新 0/0；不删除锁、uncertain/inflight marker，不越过 host binding，不关闭他人 CS6。
- **native 采集超时：** 区分 RSL 加载、初始化、安全沙箱/loopback、运行时异常。保留输入/输出；不能把没有 trace 解释成“没有 bug”。只清理本轮创建的播放器和 collector。
- **事实冲突/未知语义：** 暂停对应路线，明确矛盾用例与 source/资源/phase；不得用周期扫描、隐藏残影、禁用受身或取消来绕过正确性。
- **归档：** 保存完整 run 目录、原始 trace、隔离 SWF、编译回执和 source-map；资源体积大可保留实际资源的稳定路径与完整指纹/来源回执，不能省略 source 绑定。不要提交任何生成 SWF 到本研究 PR。

最终关闭 #503 必须有真实生产补丁、对应原生与正式入口证据、以及玩家事故路径身份或明确的有限未复现范围。现在只转交 B，保持 Open，移除 `linux-dev` 并使用 `flash-required`，不贴 `runtime-release`。
