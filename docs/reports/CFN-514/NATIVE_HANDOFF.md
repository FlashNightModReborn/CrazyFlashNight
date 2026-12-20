# CFN-514｜开发机原生接手

**文档角色**：阶段 B/C 的单一接手与条件裁决入口。
**最后核对代码基线**：commit `856469f4aa3fbb9f689bc39996c542921a0211ba`；tree `d8587cfc35ffca6c90c9c6a3208437afdb4c6764`。
**交接记录**　阶段 A 交付时原生验证为 `NOT_RUN`。后续已完成虎形受击框修复、独立库编译与放电双向平射验收，实测范围和限制见[本地验证](LOCAL_VALIDATION.md)。下文保留阶段 A 的原始输入和复验步骤。
**权限边界**：本文件供另行获授权的开发机 B/C 使用，云端没有修改生产碰撞资产、占用开发机或发布。

## 1. 接手后先固定身份

读取本文件、[CLOUD_REPORT.md](CLOUD_REPORT.md)、[CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json) 和最新 Issue 讨论。
遵守仓库 AGENTS、art-asset-assembly、AS2 BOM、FlashCS6 自动化编译、AgentHarness/工作区与锁规范。
工具候选包含未经过原生编译的测试代码；它们的离线测试通过不能代替本地 Compiler Errors 本轮 0/0。

1. 记录实际 HEAD/tree，与阶段 A 基线比较作用域：things5 源/产物、AABBCollider、TargetCacheUpdater、Mover、BulletQueueProcessor、敌人模板、Harness。
2. 工具代码 SHA 以本轮候选为准；原生 `sourceCommit` 必须填**当前输入仓库实际 HEAD**，不能照抄阶段 A 的 SHA。
   候选尚未提交时记录 dirty path 与每个实际字节哈希；生产基线不得混入未记录改动。
3. 先核对 `things5.swf` 是否仍为 `4a5d490cd2433d655d9fe3a36aefe6b0590c64356e2b3621c591a6167ef39601`。
   若变化，重新对当前源/产物做 targeted 审计，按真实变化更新原生计划；无需重做无关全仓研究。
4. 沿现役单工作区/隔离候选合同使用可用开发机，不另开占用生产 CS6 的无身份进程。
   只用声明的 `cf7_agent_514_native` 测试槽，保留真实玩家槽保护与退出回执，不用玩家存档做实验。

## 2. 最小编译与观测顺序

| 批次 | 实际内容 | 何时需要 |
|---|---|---|
| 1 | 单个隔离 `HurtboxOracle.xfl`，一次 CS6 发布 + FP20，包含全部 E01/E02 | 必须先执行，最快区分 getter 假说与几何效果 |
| 2 | 现役隔离游戏候选的 E03 observer 构建；同一构建复用八个观测窗口 | 需要实战根因与缓存相位证据；首轮可能影响三模块，按现役 PlanOnly 选择 |
| 3 | 经条件裁决的干净 things5 资产候选，必要时第二套 E03 对称观测 | 仅在原生证据支持定点修复后；不要逐 case 重编 |
| 条件附加 | things3 合法军阀将军对照，或实证新增 A / E04 | 普通兽王负控不可达或实际新证据要求时 |

E01/E02 只覆盖微型实验。E03 observer 需要显式装入隔离副本，逐发核对实际命中和伤害。
它不自动生成目标、不伪造动作可达性、不绕过输入权威。普通兽王与虎同在 things5，可优先避免额外素材库编译。

## 3. E01/E02：直接可运行的微型实验

在完整本地源码与现役 CS6 环境的仓库根执行：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass `
  -File tools/swf-audit/hurtbox_native/run-native.ps1 `
  -PlayerPath "已核对的 Adobe Flash Player 20.exe 绝对路径"
```

runner 为本轮分配新 run 目录和 localhost collector 动态端口，生成真实 XFL，调用现役
`scripts/compile_test.ps1 -Target <实验XFL> -PublishOnly -VerifySwf <实验SWF>`，保留新鲜 Compiler 0/0 与输出刷新校验。
不编 main/asLoader，不修改系统防火墙、Flash 信任配置或玩家存档；收集失败保持 INCONCLUSIVE。
只管理自己创建的 collector/播放器，不杀 CS6 或其他会话的进程。

输出 `tmp/cfn514-native/<run>/`，至少保存：

- `source-manifest.json`：原生产形状、生产类/宏、工具及隔离源的 SHA-256。
- `native-identity.json`、本轮编译日志/Compiler Errors：CS6、FP20、源码、SWF 路径/版本/哈希与 run id。
- `native-trace.txt`：有 seq/tick/phase 的完整原始观测。
- `native-report.json`：矩阵/getter/几何完整性、条件观察与微型实验断言，`gameplay_status=NOT_RUN`。

手动重解析：

```powershell
python -B tools/swf-audit/hurtbox_native/parse_trace.py `
  --trace "本轮目录/native-trace.txt" --run-id "本轮run-id" `
  --identity-dir "本轮目录" --out "本轮目录/native-report.json"
```

### E01 观察合同

四个时间轴 placement 为 diag(1,1)、diag(-1,1)、diag(1,-1)、diag(-1,-1)；
与 `_xscale/_yscale` 属性写入、`transform.matrix` 写入及 ±180/负零/非均匀变换分路径对照。
记录实际 Matrix、getter、getRect；不预先断言哪一种分解必须出现。
`gemini_timeline_decomposition=REFUTED` 可以是有效实验结果，但输入身份、矩阵、getter 缺失时只能 INCONCLUSIVE。
其他 Flash 实现或 Python 数学模型不能替代本轮 FP20 观测。

### E02 观察合同

精确复用透明 Symbol 22 → Symbol 48，非均匀缩放留在 area 实例；调用真实生产 AABBCollider。
normal→mirror→restore→真实 thrown 旋转→退出→man 缺失→replacement→恢复，各保持四 tick；
legacy、retired、scoped、zeroDiagnostic 四种实验实现 × 左右外层朝向并列。
保留 frame script、area enterFrame 前/后、显式缓存调用前/后的真实顺序。

`missingMan` 不预定 undefined getter 写入结果。早期 child load 身份未知不伪造；稳定样本要求完整标量身份。
直接 cache 调用后的四边必须与同次真实 getRect 相符，但这个 PASS **不证明生产游戏每帧会刷新缓存**。
retired 在真实旋转正控保持直立，不能据此自动批准删除生产合法姿态同步。

## 4. E03：实际放电、缓存与命中

精确副本接入、源码锚点、真实 Harness 命令、八个窗口、采集/解析与退出流程见
[E03_INTEGRATION.md](../../../tools/swf-audit/hurtbox_native/E03_INTEGRATION.md)。
这里规定验收范围与裁决；不要把副本已生成算成已编译、已加载或已实战。

准备命令只写 tmp：

```powershell
$Cfn514SourceCommit = (git rev-parse HEAD).Trim()
python -B tools/swf-audit/hurtbox_native/prepare_e03.py --repo . `
  --out tmp/cfn514-native/e03-baseline --run-id e03-baseline `
  --slot cf7_agent_514_native --variant baseline --case tiger-a1-discharge `
  --source-commit $Cfn514SourceCommit --port 25141
```

逐文件核对隔离消费者原始 SHA，再按 manifest 复制少量 observer 源；`--verify-copy` 核验实际消费者字节。
候选必须从自己的当前源独立生成，不能复用基线 overlay 把已经退役的同步脚本灌回候选。
candidate 原同步为零条是可记录事实；合法被投负控仍须保留同步。
每个窗口使用 manifest 的独立 run id/port；先开 collector，再由已有 world_snapshot 显式 arm。
窗口结束/ACK 后显式进入下一个，禁止后台无边界轮询与反复全库编译。

### 必须采集的因果链

1. 唯一实际目标、unit/man/area 的标量身份、世界身份、外/内层帧、真实动作与朝向。
2. 同 Z、枪口世界 Y、射距与弹型；主复现为胸/腰平射，斜射、拳/剑作对照。
3. area enterFrame 前后真实矩阵/getRect；没有同步的候选该相位应明确“不存在”，不要伪造。
4. 既存 AABB、实际刷新 owner、刷新前后几何；对比静止放电与真实移动，不主动刷新来掩盖问题。
5. cache window 之前的索引/边界，以及真正 hit-test、settleHit、MISS/NULL/actualHit、HP 前后。
   普通弹预筛选已插桩；射线/联弹的其他预筛选分支如被用于验收，要补对应实际证据。
6. 状态退出、刚体/狂暴/魔法属性清理、死亡和过图；射弹普通 Object 与 MovieClip 都用独立 token，不借同名路径串线。

`shotReceipt.rounds` 只表示实际生成了多少弹，不是命中数。hit 事件、画面反馈、HP 减少和几何交集各自是不同证据。
仅有 no-damage 不能认定受击框错，仅有 getRect 正常也不能排除缓存索引先行拒绝。
自动 E03 汇总只整理观察完整性和差异；真实动作/攻击矩阵仍按 live-plan 逐项 PASS/FAIL/INCONCLUSIVE/SKIPPED。

### 最小实战矩阵

- 虎 a0/a1/a2：进入、持续、退出，左右朝向；a1 外层 index `[37,41)` 与内层放电 `[77,92)` 分开记。
- 站立/行走/跑动、空手攻击、进出近战、真实转向；静止与移动的 cache 刷新差异。
- 合法可达的受击、倒地、被投；不具备的动作列 SKIPPED 并给真实依据，不能强跳时间轴制造正常能力。
- 刚体、狂暴与魔法伤害设置/退出清理，死亡/area 撤销/过图。
- 普通兽王真实被投旋转及退出复位；不足时补 things3 军阀将军。
- 四个共享配置按当前目录核对，优先常见兽形与 height 160/190 边界；额外 A 由新审计精确触发场景补充。

每次保存实际 Host/FP20/Core、三包和素材库路径/hash、编译 0/0、加载闭包、Harness session/PID、测试槽与截图。
更换世界或单位身份时结束原窗口；不继续把新生成的同名单位当同一观测对象。

## 5. 条件修复：先证据，后 CS6 定点修改

| 原生结果 | 允许的下一步 | 不成立的推论 |
|---|---|---|
| getter 假说成立，复制确实污染 getRect/命中；该虎动作无合法姿态需求 | CS6 唯一真源退役冗余 area enterFrame，优先无持续脚本 | 不能顺手删其他单位的被投同步 |
| 同步污染成立，但有真实合法被投/旋转需求 | 在 CS6 恢复正确时间轴区间并验证退出矩阵复位 | 不能每帧强写 0 或取消玩法 |
| 镜像 getter 假说被证伪，或即时几何未异常 | 依据实际缓存相位、Z、攻击/免疫与状态证据继续定位 | 不能照计划盲删脚本 |
| 即时 getRect 正常但既存 AABB/索引异常 | 单列缓存时序证据，限定责任与回归面，再裁决 | 不能在本单自动加全局 getRect 扫描 |
| 同一合法动作同时需要真实旋转与反射，作用域结构无法表达 | 带完整原生证据回交局部补偿/显式姿态通道裁决 | 不采用全局 yscale 补偿或角度模 180 |

诊断 `zeroDiagnostic` 只用于因果证伪，不进入生产。禁止改碰撞器、TargetCacheUpdater/BulletQueue 全局兜底、扩大矩形遮掩问题。
保持 Symbol 22/48 原几何、父层注册点/体型缩放、a0/a1/a2 动画和 load/unload 行为，除非新证据明确要求另行裁决。
若变化来自生成器，先找当前真正生效的源；不要重跑 cf6-zombie-assets 旧整库 importer 覆盖手工成果。

## 6. 干净候选发布、回归与回滚

条件命中后仅在 CS6 编辑 `flashswf/arts/things5/things5.xfl` 的对应根元件与 area 实例作用域。
保存后以实际 diff 审阅碰撞资产改动，不手改生产 XML、FLA 或 SWF。
按 `PublishSettings.xml` 发布正确独立库：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 `
  -Target flashswf/arts/things5/things5.xfl -PublishOnly `
  -VerifySwf flashswf/arts/things5.swf
```

这条是干净修复素材库的发布入口；E03 插桩构建另按其隔离规划，不把 observer 类/SWF 带入正式包。
只有共享导入合同真的改变才按实际闭包追加 things-new；不拿 main/asLoader 兜底独立库。
核对本轮新鲜 Compiler Errors 0/0、输出刷新、源码/产物 SHA、导出锚点和实际加载库身份。
对新源/新产物再跑 targeted 审计与 review，不能只检查源码 A 消失。

回滚保留干净基线源、对应 SWF 和发布身份；按同一个干净提交成对恢复源与产物。
E03 测试副本在 release_all、现役 save_and_exit 与测试槽保护验证后整体丢弃/恢复，记录的插桩文件不进入生产提交。
如果修复候选失败，保存失败原始 trace 与身份，不覆盖为新一次 PASS，不移除承重断言。

## 7. 回填与最终关闭凭证

本地回填至少包含：实际 HEAD/tree 与差异、原生 E01/E02 报告、E03 基线/候选和合法负控、真实异常/修复机制、
CS6 真源改动列表、各次正确目标/Compiler 0/0/SWF hash、实际加载身份、胸腰平射和合法姿态无回归、回滚点及未决处置。
无异常复现、证据缺失、不可达或源产物不一致均按实际写 INCONCLUSIVE/SKIPPED，不把微型 PASS 代签事故修复。
依据上述凭证判断 #514 的验收范围。独立 Flash 素材库的更新不涉及正式 runtime 发布。
