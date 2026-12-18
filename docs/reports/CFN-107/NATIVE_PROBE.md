# CFN-107 原生观察与回放闭包

本页的工具已经写入候选并做了源码级自证；本次未启动真实游戏 Host/FP20、CS6 或玩家开发机。既有 GitHub 隔离 Windows C# 测试另见 [CI_EVIDENCE.json](CI_EVIDENCE.json)，未执行本页的游戏观察回放。这里是交给后续获授权原生验收环境执行的闭包，不是全自动鼠标 E2E 的完成回执。

## 已存在的正式入口与限制

隔离运行沿用 `tools/cf7-agent/harness-orchestrator.js` / `harness-mcp.js` 的 `cf7_session_start`，参数固定 `runtimeMode: "isolated_candidate"` 和 `cf7_agent_*` 槽位。不要用 `auto`，它有正式 runtime 回落路径。保持该 MCP/编排进程存活；`harness-cli.js start` 的单次进程退出会调用 dispose/shutdown，不能当作一个持久会话启动器。

采集器只使用现役 `session.status`、`world.snapshot`、`logs.query`，可选 `web.screenshot`。它读取调用者明确给出的 `harness-state.json`，核对当前 PID/sessionEpoch、isolated runtime、Core hash 和精确已绑定槽位，不扫描或接管其他会话，不启动/停止游戏，不发送控制输入。

AS2 `AgentHarnessService.sampleMask` / `isVirtualKeyDown` 在 `GameInput.passiveActive === true` 时拒绝虚拟输入。故后台 `hold_mask` 不能证明本单 Host 鼠标或按键权威链；P03–P09 的真实失焦、窗口 capture、HUD 接管、DPI 与 pointer 过期仍需要在获授权的原生窗口用原键和真实鼠标操作。`web.screenshot` 仅能截当前 WebView，不能充当 Flash 世界画面。

## 观察器安装与一次试验

`scripts/test-runners/cfn-107/native-pose-probe.as` 只允许作为隔离 TestLoader/原生测试构建的显式 include；生产模块清单不安装它。它借用单位已有 dispatcher，另建一个仅记录的 driver MovieClip，不替换角色 onEnterFrame、不推进 rig、不改变瞄准目标/弹药/技能/换弹/输入门，也不会自己启用两个实验开关。没有 world 普通身份戳、没有真实单位 dispatcher 或重复安装时返回 null。

在原生 fixture 已建立真实当前 gameworld/角色和资源后，测试构建加入以下源片段。两个 include 路径按 **所在测试源文件** 解析；从本目录观察器所在的 `scripts/test-runners/cfn-107` 源目录使用如下相对路径：

```actionscript
#include "../fire-cadence-timer/native-commit-probe.as"
#include "native-pose-probe.as"

var hero:Object = _root.gameworld[_root.控制目标];
var runId:String = "cfn107-standing-candidate-001";
var channels:Array = hero.攻击模式 == "双枪"
    ? ["keepshooting", "keepshooting2"] : ["keepshooting"];
var cadence:Object = _root.attachFireCadenceProbe(hero,runId,"lifecycle",channels);
var pose:Object = _root.attachCfn107PoseProbe(hero,runId,{
    variant:"candidate", caseId:"standing-longgun",
    conditionsKey:"cfn107-ordinary-standing-v1",
    sourceSha:"<本次候选完整 40 位 commit SHA>", maxSamples:360
});
if (pose == null || cadence == null) {
    if (pose != null) pose.detach("setup-failed");
    if (cadence != null) cadence.detach();
    trace("CFN107_SETUP_FAILED " + runId);
} else {
    var detachPose:Function = pose.detach;
    pose.detach = function(reason:String):Void {
        cadence.detach();
        detachPose(reason);
    };
}
```

`maxSamples` 达到上限会自动结束；同路径替换单位、dispatcher/world 代次改变会提前以 `identity-retired` 结束。若场景需要更久，按计划取最多 1,800 帧，不能用丢尾日志冒充完成。observer 的 `begin/end`、所有帧和 shot 行共享严格连续 sequence，因此缺头尾、中间丢记录、重复和伪造成功计数都会被回放器拒绝。

候选持久容器仅在隔离 fixture 对目标角色显式置 `hero.__persistentGunPilot = true`，并由现役 `StateTransition.apply` 进入对应站立枪态。鼠标仅在真正目镜已经授予后调用 `TacticalAimController.setMouseAim(hero,true)`。这两步是测试配置，不是新的 RPC 动作，不得把它们包装成绕过 Host 的虚拟射击。baseline 不置这些标记。baseline 与 candidate 使用同一个观察器版本，baseline 的生产逻辑仍冻结在 `68bc44be588dd42e735ce3a078ad14bdcc0d2a24`。

## 自动记录了什么

| 记录 | 含义和界限 |
| --- | --- |
| `begin/end` | runId、caseId、baseline/candidate、条件键、声明 source SHA、期望样本上限、实际帧/attempt/commit/rebuild 总数、普通 unit/world ID 和末尾 pose ID |
| `frame` | system/game/rig 三种时钟、getTimer、mode/方向/状态、普通 unit/world/pose ID 与 man 代次、attach/rebuild、advances/lastAdvanceFrame/samples/commits/ready、主副手计数、暂停/换弹/输入门 |
| 绑定配置与成本计数 | 当前 rig **绑定时**的 profile 名和角窗；Persistent 的 solves、Cowboy 的 poseWrites 分列；另记 authorPoseWrites/guideReads/fallbacks。没有提供该字段的旧实现记 null，不由请求中的 `unit.__gunPoseProfile` 猜测当前生效值 |
| Host 样本字段 | manualEnabled/manualValid、pointerValid、pointerEpoch、geometry、pointerSequence、目镜当前 source/reason；不主动请求样本，不刷新过期点 |
| `attempt` | 当前实际 processShot 的 slot、枪口世界坐标、shootX/Y/Z、velocity、Z 仿射映射、姿态与弹道夹角、目标 Z 残差。**此事件发生在发射前，不是成功发射回执。** |
| `commit` | 复用现役 `updateBullet` + 当前非 busy/retired cadence lane，关联该 slot 的先前 attempt；同时记录姿态真实 commit 计数。双枪计划要求主/副两条精确 channel+slot 均提交；候选还必须在各自 attempt→commit 之间观察到对应 commitsMain/commitsSub 增加 1 |

baseline 没有 `__gunPoseToken` 时，观察器只在 man 上加自身的诊断普通 Object 标记；不以 MovieClip 路径字符串冒充代次。卸载时按精确标记清理，不删继任者的状态。

unit ID 绑定观察器在单位上的普通标记，world ID 绑定现役 world 普通身份戳，pose ID 绑定真实 pose token（baseline 使用上述诊断标记）。这些数字仅在该 runId 中有意义；日志不序列化实际对象，也不把不同 run 中相等的数字当成同一实例。单位/世界更换自动结束该 run；新的 man/pose 会获得新的 ID。

`rigFrame` 和 `lastAdvanceFrame` 来自 `_root.帧计时器.当前帧数`，与暂停期间不增长的 `server.gameFrame` 分开。校验器按所有 frame/attempt/commit 观测检查同一 pose 的计数：实际推进帧戳不变时不得再加 advances；两个已推进帧戳之间的计数增量不得超过帧戳差。观察器可能在 rig tick 之前或之后执行，因此活动 gameFrame 的计数预算只允许**整个观察区间共享一次**的相位余量，不能每相邻样本重新加 1；同时检查每个后续子区间，早先停步不能为未来多推进积攒预算。这允许合法的采样相位切换、跳帧观察和暂停恢复，拒绝持续每帧 +2。它是采样计数的一致性门，未观察到的每次调用仍需生产方法体门和原生专项补证。

`mouse-authority` 必须先出现有效 Host 样本，随后在手动开关仍开启时出现失效样本。只有启动时无效、最后关闭手动开关，均不算撤销通过。check JSON 给出有效/撤销两行的 sequence 和 system frame；它证明该次撤销的先后关系，P03–P09 中不同焦点/HUD/capture/geometry 原因仍须分别执行和关联证据。

`muzzleError` 是 processShot 已投影出生点与本次实际传入枪口之间的 XY 距离；`boreVelocityError` 是真实枪管轴与投影速度夹角；`targetVelocityError`、`targetZResidual` 对照本次目镜目标。离散/固定射角或无目镜时部分字段为空。后坐、角度约束和旧 `|dy|<1` 冻结 Z 会产生有意义的残差，回放器报告分布，不假定所有场景误差应为 0。

`getTimer` 的 p50/p95/p99 包含 trace、JSON 和几何采样开销，只用于识别卡顿/时序异常。性能门必须另跑关闭 observer 的同条件 baseline/candidate；工具输出恒带 `performanceClaim:false`。

## 采集、校验和对照命令

先离线打印计划，核对六组实验及最少操作顺序：

```powershell
node tools/cfn-107/native-probe.js plan
```

在已有获授权的隔离 Harness 会话里完成上面的观察器安装；保持原生 trace 文件存在，然后启动只读采集器。`--state`、`--trace` 必须替换为该会话实际返回/生成的路径，输出目录必须是项目 `tmp` 下尚不存在的新目录：

```powershell
node tools/cfn-107/native-probe.js record `
  --project-root . `
  --state tmp/agent-harness/sessions/<实际会话>/harness-state.json `
  --slot cf7_agent_cfn107 `
  --trace <实际原生trace文件绝对路径> `
  --out tmp/cfn107-native/standing-candidate-001 `
  --duration-ms 15000
```

录制会保留 `session.jsonl`、`world.jsonl`、`host-logs.jsonl`、`pose.trace`。若本段实际打开了 Web 面板，可追加 `--web-screenshot true` 留该 WebView 的截图及回执；世界画面仍由现役授权观察能力或原生人工截图收集，不能由本脚本伪造。

完成后离线校验；原生 fixture 没启动 Harness 时，也可直接对 focused runner 保存的 trace 做同样校验：

```powershell
node tools/cfn-107/native-probe.js check `
  --trace tmp/cfn107-native/standing-candidate-001/pose.trace `
  --case standing-longgun --run-id cfn107-standing-candidate-001 --variant candidate `
  --source-sha <本次候选完整40位commitSHA>

node tools/cfn-107/native-probe.js compare `
  --baseline <baseline原生trace路径> --baseline-run cfn107-standing-baseline-001 `
  --candidate <candidate原生trace路径> --candidate-run cfn107-standing-candidate-001 `
  --case standing-longgun
```

`conditionsKey` 是两组试验共同配置的检查键，不能单独证明环境同一。另附源/SWF/Host hash、存档副本 hash、装备与容量、目标 X/Y/Z、镜头/DPI 和输入顺序。回放器确认日志闭合和已声明覆盖，不会把字符串中的 SHA 当成已发布二进制证明。射击周期日志仍可使用现役 `tools/fire-cadence/check-native-trace.js` 与显式期望通道/帧跨度做独立复核。

## 最少人工顺序

1. 一次性选择授权原生环境，构建冻结 baseline 与候选隔离产物并记录 hash；准备同一 `cf7_agent_*` 副本和计划中的 AK47、M1911、Glock 18（均来自现役 item XML）。保留当前玩家槽位原件。
2. 先跑 `standing-longgun` 和 `dual-persistent`。同样左右向开火、站走，双枪两手都实际开火；日志核验 token、重建、ready、两 lane 的各自回执和推进时钟预算。失败就停止后续扩展。
3. 跑 `walk-aim`、`four-firearm-states`、`reload-equipment-lifecycle`，在既有状态/装备 UI 下触发；日志自动记录，技能/换弹的视觉与装扮引用按主原生矩阵确认。
4. 最后跑 `mouse-authority` 和 POINTER_AUTHORITY 的 P03–P09。先确认有效样本，再保持手动模式开启，让指针跨 HUD/边界或暂停/失焦，最后返回并关闭实验开关；日志核对先有效、后撤销。DPI、重建和切场景各开新 runId。
5. 每段只回传 trace/check JSON、首个失败编号和对应截图；没有证据的门保持 pending。全通过后仍由主交接方案决定是否进入后续发布审批，本工具不合并、不发布、不关闭 Issue。

## 云端工具自证

`node tools/cfn-107/test-native-probe.js`：110 个断言、24 个负控通过，直接擦除类型执行 tracked AS2 observer，再以实际生成 transcript 检查 baseline/candidate。包含合法的 rig 前采样、前后相位切换、跳帧采样、暂停时两类时钟分离；双枪仅主手、只有起始无效指针、持续每帧 +2 三条已证伪路径均被拒绝。缺 BEGIN/END、中间记录、重复、条件漂移、虚假成功、身份/profile/推进戳缺失及按发推进也被拒绝。这是观察/校验工具本身的源码证据，**不是原生试验通过**。
