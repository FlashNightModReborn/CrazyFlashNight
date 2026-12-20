# E03 隔离接线与原生交接

本目录提供实际可生成的源码 overlay、受已有 Harness 绑定约束的 AS2 adapter，以及精确接线点。
云端阶段只生成和检查了副本。后续已在隔离游戏中完成基线与修复对照，逐发判定及未覆盖场景见 [#514 本地验证](../../../docs/reports/CFN-514/LOCAL_VALIDATION.md)。
E01/E02 的 `run-native.ps1` 不执行本页的 E03。所有本页原生步骤只供另行获授权的 B 阶段使用。

## A 阶段：可直接执行的源码准备

在包含工具和全部源资产的仓库根运行：

```powershell
$Cfn514SourceCommit = (git rev-parse HEAD).Trim()
python -B tools/swf-audit/hurtbox_native/prepare_e03.py --repo . `
  --out tmp/cfn514-native/e03-baseline --run-id e03-baseline `
  --slot cf7_agent_514_native --variant baseline --case tiger-a1-discharge `
  --source-commit $Cfn514SourceCommit --port 25141
```

加 `--check` 复查输出字节。命令仅写 `tmp` 下的 `overlay/` 与 `overlay-manifest.json`。
主复现计划一次生成八个预声明窗口：先指定 case，再按 `live-plan.json` 覆盖其余虎状态和普通兽王被投负控。
每个窗口有不同的 `run_id` 和 localhost 端口，例如 `e03-baseline-w1 / 25141`；同一原生构建不按 case 重编，也不依赖 Windows 对上轮端口的立即重绑。
普通兽王与虎同属 things5。另选军阀将军时，用 `--unit-type 敌人-军阀将军 --case legal-thrown-negative-control`，
生成器会正确绑定 things3；这只在普通兽王不能提供可达正控时增加一个专项编译批次。

生成器核对真实 `data/units/units.json` linkage 和所有精确源锚点，记录原始/overlay SHA-256、接点和编译目标。
声明 source commit 必须等于输入仓库实际 HEAD；manifest 另记 tree 和作用域内未提交变更，baseline 拒绝生产输入有修改。
领取冻结基线另存 `frozen_baseline_commit`；工具交付提交会改变 HEAD，不能把冻结 SHA 硬贴成本次消费者源提交。
非 Git 输入明确记 `UNVERIFIED_NO_GIT`，不能进入原生身份验收。工具自身哈希与被测仓库哈希分开，允许从交付工具读取另一个源副本。
它不创建单位，不调用 `gotoAndStop` 制造状态，不改矩阵和帧区间，不改变真实伤害返回值。
候选必须从**实际候选源码**独立生成。若候选已退役虎的同步，允许零匹配并记录该事实，不把基线脚本补回候选。
合法被投控制的同步仍要求存在。

## 原生消费者的有限接入步骤

1. 保留本轮源码仓库作为只读输入，选择已建立的完整隔离测试源码副本 `$LabRepo`。
   它的游戏资源、Native Runtime 和装载闭包必须沿现役 AgentHarness/候选构建合同完成身份核验；不能把正式源码目录当这个副本。
2. 读取 `overlay-manifest.json`。对每个将覆盖的相对路径，先核对 `$LabRepo` 的 SHA-256 等于 manifest 的 `original_sha256`。
   任一不同就停止并从该候选重做准备；这一步防止把基线 overlay 覆盖条件修复。
   将这些**已核对的少量文件**复制到同路径，保存原始字节副本。目录与文件列表完全来自 manifest，不递归覆盖整个仓库。
3. 使用同一条准备命令，追加 `--verify-copy <LabRepo绝对路径>`。
   该模式逐文件核验消费者字节，成功仅输出 `SOURCE_COPY_VERIFIED_NOT_COMPILED`，不会编译。
   `--repo` 仍指独立、未插桩的对应 baseline/candidate 源；不能拿已经覆盖的消费者重跑生成器而二次插入。
4. 在 `$LabRepo` 中先跑现役编译规划，再按其最小模块集构建；不要为每个窗口重复三包全编：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target publish -PlanOnly
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target publish -TimeoutSeconds 900
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 `
  -Target flashswf/arts/things5/things5.xfl -PublishOnly -VerifySwf flashswf/arts/things5.swf -TimeoutSeconds 900
```

这里的 `publish` 是现役三模块编译别名，产物只属于所选隔离源码副本；不是正式 runtime promotion。
若选择将军，最后一条按 manifest 的 `asset_targets` 改成 things3。不编 main。
输入变更可能使首轮编译三个模块，费用明显大于 E01/E02；先完成微型单批次，再按缺失的实际证据决定是否进入本批。
复制/编译/部署到隔离消费者仍是 B 阶段工作，云端不把生成 overlay 算作它们已完成。

现役 `tools/cf6-body-scale/prepare.py` 与 `tools/cf6-field-combat/TestLoader.as.template` 可用于只需真实 RSL/初始化的较小原生对照。
本单没有直接执行其生成器：它会写自己的模板和测试类；body-scale 夹具还会冻结时间线、构造假时钟及简化地图，
因此不能作为实际放电、移动缓存和命中时序的 E03 成功证据。实际战斗优先复用已可用的隔离游戏场景。

## 同一构建中执行八个窗口

从 `$LabRepo` 运行现役 `node tools/cf7-agent/harness-mcp.js` 并保持这个 MCP 进程存活。
使用以下已有工具调用；不要用 `auto` 或执行一次即退出的 `harness-cli.js start`：

```json
{"tool":"cf7_session_start","arguments":{"slot":"cf7_agent_514_native","runtimeMode":"isolated_candidate","fresh":false}}
```

绑定实际测试槽后，沿正常地图/选关入口进入包含目标的真实场景。`world_snapshot` 中的单位 `id/name/state/direction/x/y/z`
用于核对实际目标；adapter 还要求精确 `unit.兵种`，且同类存活单位恰好一个。不存在或不唯一时不挑“第一个”，也没有 spawn 后门。
`data/units/units.json` 的实际 ID/linkage 已保存在 manifest，地图可达性仍须真实观察。
先保存 `cf7_session_status` 的 runtimeIdentity/PID/可执行路径和散列；`isolated_candidate` 仅表示模式，
解析器仍可能按 active 指针或最新 metadata 选择候选，不能代替精确 Core 与资源闭包身份核验。

每个窗口先在另一个本地终端启动唯一 collector。`--run-id` 和 `--port` 必须使用 manifest 中该窗口的值，输出目录必须尚不存在：

```powershell
python -B tools/swf-audit/hurtbox_native/collect.py --out tmp/cfn514-native/e03-baseline-w1 `
  --run-id e03-baseline-w1 --port 25141 --timeout 600
```

然后显式调用现役 `cf7_world_snapshot`，`{"includePlayer":false}`。隔离 overlay 在现有 `buildWorldSnapshot` 的读路径中 arm 当前窗口，
连接成功、Harness 仍绑定声明槽位、唯一目标存在后才开始；没有新 RPC，也不接受自由代码或状态命令。
正常 `cf7_world_act` 可用 `move_to`、`hold_keys`、`tap_key`、`release_all` 做已授权输入；例如：

```json
{"tool":"cf7_world_act","arguments":{"act":"hold_keys","keys":["attack"],"durationFrames":60}}
{"tool":"cf7_world_act","arguments":{"act":"release_all"}}
```

实际键名/方向以当前绑定角色的输入配置和 `AgentHarnessService.maskBitForKeyName` 为准；若该角色处于 `GameInput.passiveActive`，
虚拟输入拒绝是原合同，不得旁路。Host 鼠标权威、画面和人类可见效果需要现役授权的原生输入/截图证据。

每窗最多 240 个观察 driver 帧、总共最多 1,800 samples。原 area、状态机和碰撞队列照常执行。
collector 收到 `live-complete` 后只回 ACK；adapter 收 ACK 才允许下一次 `world_snapshot` arm 下一个预声明窗口。
窗口之间先记录结果并启动下一窗口 collector，再调用 snapshot；无需重新编译。
正常窗口结束的原始 status 仍为 `INCONCLUSIVE / bounded-window-complete-review-required`：它表明收集结束，不自动代签真实动作和命中验收。
掉线、单位/世界/槽位身份更替和采样耗尽均明确结束未决。不能把重启后的同名路径当成同一单位。

## 精确接线点与数据含义

| 源码锚点 | 记录 | 限制 |
| --- | --- | --- |
| `AgentHarnessService.buildWorldSnapshot` 的 `var gw` 后 | 绑定声明槽位的显式 arm | 不新增生产默认探针，只有隔离副本包含调用 |
| `AABBCollider.updateFromUnitArea(unit)` 入/出 | 同次真实 getRect、实际缓存四边 | 仅记录实际调用，不主动刷新 |
| `Mover` 八处、`TargetCacheUpdater` 两处、敌人模板三处原 update 调用 | `refreshOwner=文件:源行` | 其他调用者记 undefined，不伪造 owner |
| queue 的 `unitLeftKeys=cache.leftValues` 后 | watched 单位在缓存中的索引、左右键 | 索引 `-1` 保留；扫描窗完全排除也有样本 |
| 普通扫描 `hitTarget=unitMap[unitIndex]` 后 | Z/目标过滤和 AABB 检测前 | 射线/链分支的预筛选没有以此冒充覆盖 |
| 普通弹进入扫描及实际拒绝分支 | 按 tick 与弹体 ID 关联扫描窗、弹框、Z 差和允许范围，标注窗口、标记、存活条件、Z、AABB 和多边形拒绝 | 只看当前玩家发射的弹。窗口拒绝可在同一弹到达前重复出现，不能按日志行数计算漏弹 |
| `settleHit` 入口、`ctx.actualHit=actualHit` 后 | HP 前后、actualHit、dodgeState、NULL 身份 | HP 差与真实命中分列；异常退出仍未闭合 |
| settleHit 三条显式早退 | selection-probe / huofeng-pulse / sbc-contact reason | 不把未进伤害计算的分支算实际伤害 |
| 敌人标准 `状态改变` 中真实 `gotoAndStop` 前后 | state-exit / state-enter-requested | 请求进入不等于子时间线已稳定 |
| 普通兽王自定义的状态改变 | 本地状态赋值及跳帧前后 | 保留狂暴时拒绝击倒的原分支 |
| 资产原 `area._rotation = _parent.man._rotation` 前后 | 原生 ClipEvent 的实序 | 原语句完全保留；已退役候选不存在该相位 |

射弹 `projectileId` 来自独立普通对象 token，支持真实透明弹、近战和对象化联弹；不是 `_name` 或 MovieClip 路径。
`muzzleWorldY/sourceZ` 读取实际 `bullet.shootY/shootZ`（生产 BulletInitializer 的位置来源），当前弹体 Y/Z另列。
token 仅在本轮隔离观察中附加，结束只删除同一 token；观察成本和对象保留不属于生产性能数据。

## 原生回执与回滚

保存 overlay manifest、每窗口原始 trace/collector result、实际消费者源码核验、CS6 版本及 exe SHA、各次新鲜 Compiler 0/0 与输出日志、
FP20/Host/Core 身份、三包和 things5/things3 SWF SHA、装载闭包、Harness sessionEpoch/PID、测试槽保护前后清单以及真实截图。
`parse_trace.py` 的自动 PASS 合同只适用于 E01/E02，不能用来代签 E03。
`parse_live.py` 是 E03 的可执行汇总入口。先按 [live-identity.example.json](live-identity.example.json) 填实际身份；
模板不是回执。三个模块的 BUILD 或有输入身份支持的 SKIP 都必须绑定相应真实编译日志和当前 SWF，另绑定 manifest 的资产库。
将军窗口把模板中的 things5 改为 things3；不得仅按文件名猜测实际装载物。

```powershell
# 基线主复现；候选用其自身 manifest / run ID / identity 和输出目录。
python -B tools/swf-audit/hurtbox_native/parse_live.py `
  --manifest tmp/cfn514-native/e03-baseline/overlay-manifest.json `
  --trace tmp/cfn514-native/e03-baseline-w1/native-trace.txt --run-id e03-baseline-w1 `
  --identity tmp/cfn514-native/e03-baseline-w1/native-live-identity.json `
  --out tmp/cfn514-native/e03-baseline-w1/live-report.json

python -B tools/swf-audit/hurtbox_native/parse_live.py `
  --manifest tmp/cfn514-native/e03-candidate/overlay-manifest.json `
  --trace tmp/cfn514-native/e03-candidate-w1/native-trace.txt --run-id e03-candidate-w1 `
  --identity tmp/cfn514-native/e03-candidate-w1/native-live-identity.json `
  --out tmp/cfn514-native/e03-candidate-w1/live-report.json

# 默认八窗的普通兽王合法被投正控；窗口号以实际 manifest 为准。
python -B tools/swf-audit/hurtbox_native/parse_live.py `
  --manifest tmp/cfn514-native/e03-baseline/overlay-manifest.json `
  --trace tmp/cfn514-native/e03-baseline-w8/native-trace.txt --run-id e03-baseline-w8 `
  --identity tmp/cfn514-native/e03-baseline-w8/native-live-identity.json `
  --out tmp/cfn514-native/e03-baseline-w8/live-report.json
```

汇总器校验窗口/run/连续序列、真实身份和输入哈希，分列 phase、实际命中、MISS、NULL、HP 差、cache/getRect 差及体型/等级/朝向。
已绑定但缺相位的记录为 `BOUND_RAW_PARTIAL`，相位齐全才可记 `BOUND_RAW_COMPLETE`。报表仍以 `INCONCLUSIVE / 3` 退出，人工原生验收另行判定。
例如基线被弹框剔除时没有伤害结算，修复后的常态也没有被投专用同步回调。保留缺项并逐条解释，与记录不完整或身份漂移分开。
缺 getter、token、相位、真实编译/可执行身份不会被窗口 complete 或 collector ACK 抹掉；任意相位 cache 差不自动定性为缺陷。
E03 按 `live-plan.json` 把每项真实姿态/朝向/攻击、伤害/免疫、移动/站桩重采样和退出分别判定；缺相位或真实不可达要附理由。

退出先 `cf7_world_act release_all`，再 `cf7_session_save_and_exit`，核验测试槽与玩家槽保护回执。
只有本轮隔离副本可以恢复备份源码或移除已记录的 overlay 文件；正式仓库和正式二进制始终不参与该覆盖。
条件修复另建干净候选，重新从其当前字节生成 overlay，保持 baseline/candidate 对称。
不要把观察器、插桩源、实验 SWF、临时 driver、回执 marker 或候选输出发布为正式游戏资产。
