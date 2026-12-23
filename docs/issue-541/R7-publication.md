# R7.2：当前创作源、历史证据与一次性迁移验收

## 裁决

`source-closure.py` 的 PASS 只表示当前工程关系成立，始终返回 `DAILY_SOURCE_ONLY`、`nativeStatus: NOT_RUN`、`releaseAllowed: false`。作者可沿现有真源与装配链修改形状、矩阵、时间轴、音频内容、声音时长和路径，再生成对应源文件。历史恢复报告不再作为这些当前文件的逐文件哈希白名单。

本单的 11 项原生检查和 5 项音频观察属于 **CFN-541 此次迁移的版本验收**。它们不成为每次普通调参都要重做的日常协议。普通作者修改后，日常源门仍可 PASS；这不会给已安装 SWF 或新改动授予原生 PASS。

| 对象 | 日常检查 | 显式版本验收 | 历史重放 |
|---|---|---|---|
| 当前 AS2／XFL／配置 | 当前 owner、调用与依赖关系，禁止退役消费者及新增受保护全局方法接管 | 绑定本次 `sourceInputs` 与真实 Git 实体 | 原始取证文件保持不变 |
| 当前炮台真源 | 四个现役导出、source map、Include 身份和传递依赖闭包 | `things.swf` 四导出逐名唯一 | `recover-turrets.py --historical` 对原恢复提交检查旧哈希 |
| 当前音频 | 当前 `audio-sources.json` → WAV → XFL/WAV/DAT 装配关系 | 当前 PCM 元数据／载荷与实际 SWF 导出对应 | `recover-audio.py --check` 对原载体重放提取 |
| 退役归档回执 | 读取小回执自身字节／哈希／结构及非空引用，返回 `HISTORICAL_RECORD_ONLY` | 读取所选版本的观察文件及实际捕获附件 | 不修改旧回执或旧哈希 |
| 实际 3 模块 + 2 美术 SWF | 不给原生授信 | 五个实际文件、模块 owner、当前接口、当前声源、完整版本证据 | 不以原版本字节锁死合法新编译 |

日常历史记录检查不要求旧视频、截图或日志永久安装在每个作者工作区。它也不宣称已经重新验证这些媒体。显式 `--acceptance` 才读取所选版本的全部观察记录和捕获附件。

## 当前作者入口

炮台继续使用 `flashswf/arts/things` 的现役 XFL、`data/items/asset_source_map.xml` 和现有发布入口。默认 `recover-turrets.py` 只检查当前闭包；不强制源图形、帧数、脚本、内部名称或文件数等于初次恢复快照。`--recover` 是显式的历史重装操作，会覆盖所负责的恢复源，不能当作日常创作前置步骤。

音频的当前输入为 `tools/issue541/audio-sources.json`。固定的 `Sam4CannonChargeFull`／`Sam4CannonRollLoop` 是现役运行时 linkage 接口；WAV 路径、内容和长度可变。装配器实际解析 PCM16、单声道、44100 Hz 的非空 WAV，并从当前样本计算输出。`audio-provenance.json` 保留历史来源，不手改其哈希来放行新声音。

```powershell
python -B -X utf8 tools/issue541/assemble-audio.py
python -B -X utf8 tools/issue541/assemble-audio.py --check
python -B -X utf8 tools/issue541/recover-audio.py --source-only
python -B -X utf8 tools/issue541/recover-turrets.py
python -B -X utf8 tools/issue541/source-closure.py
```

`asset_paths.py` 在仓库／XFL 名称边界将反斜杠规范为 `/`，文件系统访问仍由 `pathlib` 执行。它不改大小写或 Unicode；拒绝盘符绝对路径、越界 `..`、冒号和控制字符。Windows 路径对象、manifest、Include、media 和 source-map 的可复跑端口对照已纳入 publication suite。**真实 Windows／CS6 运行仍为 NOT_RUN**。

## 显式本次迁移验收

先按现有发布路线编译完整三个模块和两个美术 owner，再捕获本次输入并执行该版本的原生检查。工具不编译或修改生产 SWF。

在候选生产输入已经提交、五个产物已齐全且静态接口成立后，用新路径建立上下文：

```powershell
python -B -X utf8 tools/issue541/check-native-artifacts.py `
  --capture-context tmp/issue541-native/run-A-context.json `
  --run-id local-run-A
```

捕获会记录实际 `candidateCommit`、`candidateTree`、当前 `sourceInputs`、五个实际产物哈希和 `bindingSha256`。文件以 exclusive create 打开；已有路径拒绝覆盖。它仍是 `templateOnly: true`、`nativeStatus: NOT_RUN`，不会填写 PASS、评审者、机器或工具版本。

接受回执使用 `cfn541-native-acceptance.v2`。每项原生／音频结果必须有非空评审者和观察引用 `{path, sha256}`。观察记录使用：

```json
{
  "schema": "cfn541-native-observation.v1",
  "bindingSha256": "同一上下文的绑定摘要",
  "gate": "native:CS6Things",
  "status": "PASS",
  "observation": "实际观察到的结果及判据",
  "files": [
    {"path": "tmp/issue541-native/run-A/capture.log", "sha256": "实际捕获文件摘要"}
  ]
}
```

音频 gate 前缀是 `audio:`。仅填 PASS 字符串、无观察、无实际附件、错 gate／错绑定、附件丢失或哈希变化都拒绝。回执以路径和预期哈希明确选择：

```powershell
python -B -X utf8 tools/issue541/check-native-artifacts.py `
  --acceptance docs/issue-541/acceptance/run-A.json `
  --acceptance-sha256 <该回执的实际SHA256>
```

`charge.swf` 仍隔离且未执行原生签收时，此门应 BLOCKED。本次删除载体后，manifest 的 `legacyAudio.retirementAcceptance` 指向已经验证的不可变回执；普通作者以后不需要改写该回执。

版本 A 和以后明确进行新版本验收的 B 各有自己的上下文、输入集、五产物、观察附件和回执。B 不修改 A 的哈希。A 作为 `HISTORICAL_RECORD_ONLY` 可继续证明原删除记录的完整性；A 不能签收 B 的当前输入或产物。

Git 身份规则刻意允许验收回执随后被提交：声明的 commit 必须真实存在，tree 必须与它相符，且该 commit 到当前工作区的差异不能涉及本次 `publication_inputs`。输入在声明 commit 中必须是存在的 blob。仅随后添加证据／退役引用不改变生产输入，避免“回执含 HEAD、manifest 含回执 hash、HEAD 再改变”的自引用循环。虚构 commit、错 tree、旧 commit 借用新生产输入、未提交的新增输入都拒绝。

这些检查证明文件身份、关联和记录完整性；**不能判断人类提交的录像是否蓄意伪造，也不能代替 AVM1、听音或画面签收**。合成测试的 PASS 只用于验证协议，所有原生项仍标 NOT_RUN。

## 实际产物与源码检查的边界

- 实际 `things.swf` 四个目标 `ExportAssets` 必须各出现一次，并指向已定义、具有有效时间轴的 `DefineSprite`；断开的 character ID、Sound 等错误目标和重复 character 定义均拒绝。既有解析器会将同名导出映射覆盖，但保留 `duplicate export` 诊断；入门计数将这些重复重新计入。目标缺失／重复、断 ID、错误类型和重复定义负控均经过真实 `swf_inventory` 的内存 SWF 解析链。
- Antigravity 的命名 `枪口位置`、`动画` 和 SBC `area` 从当前 XFL 读取，再比较实际 SWF 的首帧命名 placement 及完整六分量矩阵。它不把初次恢复矩阵或 `area=40` 写成长期准入值。配方 → XFL 由独立资产门检查；此门负责 XFL → SWF。
- 当前两个 Sound 导出必须唯一，并与当前 WAV 的声道、位深、采样率、样本数和 PCM 载荷相符。历史提取哈希不参与当前内容准入。
- 矩阵／导出匹配不能证明内部动画逐像素一致、原生坐标语义、音色、碰撞效果或真实性能；这些仍由原生签收完成。

## 全局权威与可选显示资格

全局方法写入检查覆盖实际 module catalog 的 AS2、生产逻辑／宏／美术 AS2 和生产 XFL 的实际 `<script>`，不依赖 `Sam4*` 文件名前缀。只对包含受保护名称的 XFL 抽取脚本，避免对大块矢量 XML 做 AS tokenizer。注释和说明字符串不是执行代码；缓存以不可变源码内容和当前方法集合为键，不能因路径没变而漏检。显式版本输入包含编译宏和装配器共用的路径 helper，避免漏掉这些真实输入。

真实 module XFL 帧脚本和 catalog 类的传递 `#include` 也进入同一消费者／全局方法／版本输入检查。解析复用现役 `asloader_incremental_inputs.py` 的指令与路径规则：帧脚本的嵌套 include 保持 XFL project base，类脚本同时采集物理目录和类根的现存候选。因此通信、引擎、展现、逻辑系统分区、bootstrap 及以后新增的合法 include 目录自动进入闭包；不再依赖补目录名单。源不存在或 include 成环拒绝。现役发布配方及入口自身也进入显式版本输入。

现役 `_root.子弹区域shoot传递` 写入者按具体路径／职责声明：标准射击定义、`CfxAncientTurretPatch` 的炮台最终射击门，以及 `CombatMotionTelemetry` 的资格观察器。炮台门由现役 boot 安装并由其既有 watchdog 保持，本单未退役该架构或扩改炮台治理；实例仍由原炮台生命周期 dispose。观察器由显式 `installEnemyObserver` 建立 lease，`removeEnemyObserver` 仅在仍持有当前 wrapper 时恢复原方法，并释放引用；被别人替换时报告 conflict。此声明不是允许同目录／同前缀新增任意全局 patch。

这个 token 检查是有限的直接成员写入检查，不是对任意动态别名或任意生成代码的完备证明。真实启动和普通武器路线的源执行回归继续保留。

普通 MC 弹体由当前弹型数据的 `<displayLayer>Overlay</displayLayer>` 选择现有有界 owner。`AttributeLoader` 只在明确 opt-in 时建立 `displayOverlay: true`；普通类型没有默认 false 字段。`BulletInitializer` 在既有初始化边界清理复用属性袋的旧资格，factory 只检查规范化后的布尔资格，不比较三个弹名。

初始三个现役节点保留原资格；测试也从当前 XML 枚举，并用额外新增／改名弹型证明没有永久物种名单。普通弹不进入 overlay、尾迹、driver 或订阅分配。前景合同、地址带、owner 身份、世界代际和非 identity 平面回退保持原实现；不能由数据资格绕过空间合法性。实际 AVM1 层级和前景画面仍为 NOT_RUN。

## 可复跑结果

```powershell
python -B -X utf8 tools/issue541/test-publication.py
node tools/issue541/test-rendering.cjs --candidate-only
python -B -X utf8 tools/issue541/recover-turrets.py --historical
python -B -X utf8 tools/issue541/recover-audio.py --check
```

publication suite 先做一次实际日常源扫描，随后仅用内存中的目标变异文本复用该基线。炮台作者正例、Windows 端口和两个版本的 Git／SWF／观察文件均在临时目录中构造，退出后清理；不落盘改共享源码，不写生产 SWF。两个版本各读取 16 个实际合成捕获文件，验证旧回执不变，同时明确输出 `SYNTHETIC_PROTOCOL_FIXTURE_NOT_NATIVE`。

rendering 的 candidate-only 模式明确跳过三项历史 Git 对照为 `SKIPPED_HISTORY`，保留当前候选、压力和变异负控；完整历史模式仍用原冻结对象验证三方事实，二者不混报。

SAM 工作流触发器同步跟随这些当前接口：include 解析器变更、整个 things owner、任意仓库相对 WAV（大小写扩展名）以及原生模板变更都会触发本门。此处仅调整 SAM 工作流；非 SAM CI 和全仓指南仍归 #552。扩大触发不增加运行时成本，也不把文件名前缀变成新的作者接口。
