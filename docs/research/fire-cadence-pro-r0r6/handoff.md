# 本地 Agent 接续：编译、原生验收与候选交付

冻结基线：`4ff9a888bc7e861e2417440c0b3d43a4e13ebe4d`。
目标分支：`codex/fire-cadence-pro-r0r6`。本文件对应 [总报告](README.md) 的候选源码，不授予合入 main、部署正式版本或修改武器平衡参数的权限。

## 1. 接收后先做什么

使用交付的提交/补丁及 `checksums.sha256`，在既有工作区保护用户改动。无需重新扫描、人工重读全部武器或重做算法选型。
候选补丁含生产AS2、原生测试、云端回归工具、模块归属和研究文档；完整机器数值/资产清单在证据归档。
补丁应用到冻结基线时可以先只读检查：

```bash
git rev-parse HEAD
git apply --check /path/to/CFN-FIRE-CADENCE-PRO-R0R6.patch
```

如果当前分支已有后续业务修改，建立隔离候选并解决真实冲突；不要用覆盖目录或reset丢弃既有工作。
完整游戏候选需要项目根符合当前资源基址合同（本地通常为 `.../resources`），纯云端数学/源方法回归不要求这种目录名。

云端复跑入口（Node24+、Python3.10+；不安装npm依赖）：

```bash
node tools/assemble-collapsed-frame.js
python3 -B -X utf8 tools/build-asloader-modules.py
node tools/fire-cadence/cloud-verify.js --output /absolute/path/to/cadence-cloud-receipts
node tools/fire-cadence/balance-scan.js --repo . --out /absolute/path/to/cadence-numeric
```

前两个生成命令必须串行；新检出没有gitignored的模块编译目录，先生成才能运行完整`--check`。
生成只更新现役工具拥有的派生物；若生成结果超出本候选差分，先核对输入身份，不接受额外变化。
总入口只读取候选源码，保存stdout/stderr、exit、命令和文件哈希，不将原生未执行项算作通过。
全量差分已经生成；源码未变时核对哈希即可，不需要反复扫描170,438行。

## 2. 编译与测试顺序

先读现役 [Flash编译合同](../../../agentsDoc/testing-details.md#flash-core) 与 [runner说明](../../../scripts/test-runners/shoot-reload-timeline/README.md)。
执行环境必须有已绑定CS6及既有编译任务，遵循仓库/机器mutex、TestLoader scratch恢复、宿主所有权与font admission。
不要创建旁路编译脚本，不手改SWF，不删除未确认的inflight/ownership marker，不把旧trace当本次结果。

### 2.1 生成一致性与小闭包

```powershell
chcp.com 65001
node tools/assemble-collapsed-frame.js
python -B -X utf8 tools/build-asloader-modules.py
node tools/assemble-collapsed-frame.js --check
python -B -X utf8 tools/build-asloader-modules.py --check
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-fire-cadence-timer-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-fire-cadence-warmup-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-shoot-reload-cadence-tests.ps1
```

首轮不使用 `-SkipCompile`。该开关只能完成相应静态准备，不能给这批AS2源码签收。
记录每个focused runner的本轮suite、fresh Compiler `0/0`、新鲜trace、runId、SWF哈希和scratch恢复结果。
出现编译错误先保留完整Compiler/Output，再修实际源码；不能修改断言或编译前提把失败变绿。

### 2.2 真实上身、通道与下游

下面各runner串行执行；不要并行抢CS6与共享TestLoader。timeline入口已串行覆盖Cadence、GS、Ammo、LongGunSubWeapon、PistolRecoil等suite。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-shoot-reload-timeline-tests.ps1 -TimeoutSeconds 600
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-weapon-spread-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-weapon-spread-lifecycle-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-enemy-dual-gun-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-managed-longgun-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-chain-aggregate-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-chain-aggregate-tests.ps1 -Lifecycle
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-weapon-animation-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-dual-870-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-sam4-weapons-tests.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run-pilebunker-m7-tests.ps1
```

timeline可按既有 `-Hunter` / `-Awp` 定向复验，但不得用子矩阵替代所改核心的整组验证。
CF6作者预算没有迁移，仍需追加现有 `scripts/run-cf6-soldier-asset-tests.ps1` 证明共享核心更新没有破坏其外层动作合同。

### 2.3 asLoader候选

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -TimeoutSeconds 900
node tools/audit-as2-class-embedding.js
node tools/check-as2-inheritance-order.js
```

新增 `FireCadenceState` 归shared类集；ShootCore/WeaponFireCore/Spread/timer在Shared，EnemyDualGunService在Logic。
三件候选 `asLoader.swf / asLoaderShared.swf / asLoaderLogic.swf` 必须按现役工具链一同核验。
本期未改XFL结构，不要求仅为本候选重编主游戏或未修改的资产库；任何后续XFL修复再按实际owner编译。
publish模式本就剔除trace，以逐件fresh Compiler与产物刷新及类归属/继承门验收，不能等待不存在的publish trace。
云端包中的冻结SWF清单只说明旧基线，不是候选二进制。

## 3. 真实提交采集

`scripts/test-runners/fire-cadence-timer/native-commit-probe.as` 是显式测试探针，不在生产根或模块表中启用。
在采用 `scripts/` include base 的隔离TestLoader模板里，可临时加入：

```actionscript
#include "test-runners/fire-cadence-timer/native-commit-probe.as"

// unit 是本次隔离用例装配的真实角色；在开始射击前挂接。
var cadenceProbe:Object = _root.attachFireCadenceProbe(unit, "fixture-75ms-01", "continuous", ["keepshooting"]);
// 用现有真实输入/动作绑定完成用例；结束时显式封口：
cadenceProbe.detach();
```

模板的修改与恢复必须走现有scratch事务，不把手工覆盖TestLoader变成新的正常入口。
必须明确声明本实验的通道：双枪用 `["keepshooting","keepshooting2"]`，主枪+副武器用
`["keepshooting","keepshootingSubweapon"]`；在最后一个完整游戏tick执行完后再detach，不能于到期回调之前封口。
采集按 `主手射击中/副手射击中/副武器射击中` 定位真实通道，单持手枪2属于主通道，不能仅看物品槽名。
日志包含实际gameFrame、rawFrame、成功count、理想周期、计划帧、余量、两个期限和弹药。
日志中的理想周期来自 `lane.phase.intervalMs`，是下一周期；GS新按下首发的当前消费者毫秒戳仍为tap，两者不能混用。
探针封口及连续count用于拒绝遗漏首发、中段或尾部的截断日志；它仍不能自行证明编译/模块身份，需与同一runner的产物哈希绑定。

```bash
node tools/fire-cadence/check-native-trace.js --input /path/to/fresh-flashlog.txt --expected /path/to/cadence-cases.json --output /path/to/cadence-native.json
```

采集前从夹具或输入时间线写好 `cadence-cases.json`，包括每个用例的名称、合同、完整通道及有效帧跨度。
从 frame 0 采到 frame 120 的双枪夹具使用以下清单。采集文件不参与生成清单。

```json
[
  {"runId":"dual-75-80","kind":"continuous","channels":["keepshooting","keepshooting2"],"gameFrames":120}
]
```

两手合用一次 attach/detach。checker 对照独立清单核验采集帧跨度和通道，副手整段连同 BEGIN/END 缺失也会失败。
回执同时记录日志和清单的 SHA-256。

三种声明合同：

- `continuous`：从首发开始的无中断合法链，自动核验累计定点期限与上一发计划，不得混入reload或换装备后仍称同一连续段。
- `tap`：核验独立点按最小间隔与每帧上限。
- `lifecycle`：核验提交戳基本一致性；具体换弹/停火/装备身份的期望必须由对应suite或逐事件oracle补充，不能仅凭该模式通过声称所有生命周期正确。

探针依赖标准 `updateBullet` 事件；作者直接区域shoot、表现弹、旧技能出口不在该采集闭包内。
这些路径应在其已有测试边界记录真实出口/资源，不允许拿空日志作“没有套利”的证据。
开启逐发trace会改变性能，吞吐与GC采样必须另跑关闭探针的相同候选。

## 4. 原生验收矩阵

| 项目 | 用例与最小证据 | 不通过时定位 |
|---|---|---|
| 固定全自动 | 40/75/80/100/150/250ms，无阻断至少3000有效帧；每次成功戳、计划、弹药一一对应 | 区分动作许可断链、轮调度误差与实际低FPS；不要只量墙钟总弹数 |
| 整帧边界 | 作者 `8*1000/30`、小数修正、M24SWS 4275ms组合；前警长直射保持8动作帧 | 检查legacy整数转换与新定点域，禁止epsilon向前吸附 |
| 帧频饱和 | 10/15/30ms输入每通道每帧至多一次；同时保留split生成数 | 分开提交次数、组数、物理弹数与消耗 |
| 独立点按 | 普通semi、GS1/5/10；按住→松开重按→hold交替；单持手枪2必须补验 | 与上一发manualDue比较，不能用新链首发作为冷却重置点 |
| 通道重分配 | 双枪副手刚成功后切单持手枪2，再切回双枪；记录真实动作准入与两个lane | 同通道已保留正预算；基线没有跨通道期限转移，不能以此代签无套利。若真实可逃逸，在绑定边界按D2最小继承正预算 |
| 双枪/副武器 | 主副交错、同拍两手、不同周期；副武器输入在timer前/后；单手空匣 | 每lane独立deadline，虚拟装备不能每帧重建；75/80ms在120帧应分别54/51次，含首发 |
| 换弹与中断 | 逐发装填53式、整匣巴雷特、最后一发、取消后同拍借射、连续快速打断 | 旧正预算仍在，失败不推进相位，不重复资源提交 |
| 生命周期 | pause/raw帧继续而gameFrame静止；准入撤销、死亡/卸载/过图、同路径MC重建 | 记录旧owner与新owner，旧回调不能清新锁/取消新链；无墙钟追赶 |
| 联弹 | split>1，auto计划2/3交替与显式fillrate；最后补弹与下一首发同tick | 同时记录组ID、生成序号、gameFrame/rawFrame与系统回调次序；要求组内无漏/重，不假设先后 |
| 扩散 | 稳定射击、短点射、500ms左边界、停火再开、动态加减速、旧无戳路径 | 记录历史weight窗口，不用当前周期改写过去；补少量真实弹着视觉检查 |
| 暖机 | 两种300→600RPM、失败、pause、stop衰减、reload/形态/装备切换 | 时间推进只认有效活动段；成功次数模式失败不增热；已安排周期不重调 |
| XM214 | 同姿态换枪与新man初始化分别测；记录man速度/属性interval/split/额外消费/视觉 | 不先认定15或150ms；核实首组6及6→12，禁止为了通过直接改配表 |
| M134及高弹量 | capacity60、split5的组数/物理弹数；M134 PIG抡枪行为 | 普通纵向组consume1；动作打断单列，不能据30提交上限削减弹量 |
| 特殊旁路 | CF6固定动作/Elite/subweapon、后跳/追猎/绽放、牛仔入口可达性 | 保留已有作者预算；若要共享冷却，先取得第6节最小裁决 |

完整无阻断窗口的期望用测试oracle计算，必须注明首发及窗口端点是否包含。
例如75ms从frame0至3000（两端包含）为1334次，不应拿渐近13.333/s乘100秒后随意四舍五入替代逐戳验证。
长链所需弹药应在隔离夹具的合法配置中准备，禁止修改正式物品/存档或借无限弹掩盖换弹行为。

## 5. AVM1性能与GC验收

源码已经证明续射节点/闭包复用，尚未证明AVM1总CPU下降。
新方案每发含定点转换、通道验证及事务字段访问；实际发数恢复会增加弹体、命中和表现工作，不能只比较整局FPS就判断调度成本。

使用相同资源、候选模块集合和可复现随机输入，至少比较1/8/32个持续射击单位；先跑冻结旧基线再跑候选，交换次序复跑。
分别记录：

1. 固定100ms整帧武器的相同提交数场景，用于隔离调度/状态成本。
2. 75/150ms恢复射速场景，同时报告每有效帧总成本与每成功提交成本。
3. GS hold、慢枪后摇、动态provider、M134高物理弹量各自分组。
4. 实际有效帧数、游戏帧耗时分位数、完整提交/物理弹数、活跃任务峰值、任务注册/取消、长时间存活对象与可观察GC停顿。

优先复用现役agent runtime和隔离槽；遵守 `cf7_harness` 的能力与 `forbidsLegacyDrivers`，不用旧raw输入驱动绕开隔离策略。
完整路径见 [agent工具说明](../../../tools/cf7-agent/README.md#agent-harness-mcp)。只在规定 `cf7_agent_*` 测试槽中执行需要存档的旅程。
无法自动采集的视觉/手感只保留少量人工项：联弹组衔接、扩散观感、XM214转速、动作换弹恢复。

## 6. 明确的最小裁决请求

这些问题不阻止交付标准链候选，但阻止声明全游戏周期治理完成：

| 事项 | 已有证据 | 所需裁决 |
|---|---|---|
| CF6作者动作枪械 | 双重作者帧/墙钟期限、精英额外冷却真实存在 | 本期继续保留作者节奏，或另单迁移到同一gameFrame预算；不能默认删除动作限制 |
| 后跳/追猎/绽放技能 | 各自帧倍率、合批弹量、资源规则，部分直接区域shoot | 明确“技能额外预算”与“借普通枪射击”的边界，再决定共享冷却准入；不能同时声称严格D2全覆盖又无条件保留独立借射池 |
| 旧牛仔/旧双枪模板 | 源码可达符号与导出存在，当前正式选择路径尚未完全闭合 | 先证明运行时入口是否现役，再迁移或保留历史资产；不凭SWF字符串删除 |
| XM214初始化 | 同姿态属性缓存顺序与新man不同 | 原生确认目标玩法后裁决是否另修初始化一致性；本候选不重制其机制 |
| 数值异常 | 全量CSV/JSONL、阈值、条件排名、资源/触发分类 | 所有者逐类审视；不存在自动削弱阈值，D6持续有效 |

若原生测试发现新候选自身回归，优先修候选并重跑受影响闭包，不把问题重新包装为玩法裁决。
只有不可规避的既有合同冲突才提交所有者决定。

## 7. 回滚与验收出口

在未发布阶段，撤销候选提交即可恢复冻结源码；不能用此动作覆盖其他人的后续修改。
已经发布候选三包时，回滚必须恢复上一套完整三包与相应源码身份，不能只换一件Shared/Logic。
候选合入与发布是后续动作，本次没有执行。

最终原生回执至少包含：候选commit及dirty输入哈希、三包SWF哈希、Compiler/trace、逐套件结果、原生提交日志与oracle、未完成项及真实原因。
只有来源身份、fresh编译、行为断言和真实旅程各自通过，才能把相应项目从“云端前置完成/原生待验”改为“原生已通过”。
