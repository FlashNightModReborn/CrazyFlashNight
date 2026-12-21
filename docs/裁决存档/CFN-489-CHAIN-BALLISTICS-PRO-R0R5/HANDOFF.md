# CFN-489 开发机接手说明

工单：`CFN-489-CHAIN-BALLISTICS-PRO-R0R5`。日期2026-12-20。Refs #489。

**云端研究和工具已完成。下一步是首次真实原生核验，不是合并生产候选。** 本轮没有占用开发机、运行CS6/FP20、修改SWF、真实存档或生产实现。

## 1. 先知道当前裁决

优先评估 `sweep_index` 的整组成本；局部Z和连续扫中心在云端均有明确反例，不能用“E1恢复”代替完整验收。同射线出生索引保留为专用参照，但实际M134散射使它几乎退化为5条ray。全重叠64颗时sweep也需每靶64次精查，本轮不给原生性能资格。

以下三项不能一起偷偷调整：运动/生命周期相位，联弹几何查询，预算/多段平衡。现役7/18、末笔12→16、同体驻留、MISS/NULL预算先保持可观察。候选触靶记录不能逐条直接扣血。

## 2. 准备冻结环境

冻结 commit `933754b1384eb0bb07e77af3bb841c2828e565fe`，tree `cae7209853c8cb1e0bd8c1b9415406b70ad7a606`。

使用独立、完整、可编译的检出，避免切换其他人的工作目录。优先复用已有隔离工作树，确需新增时按当前AGENTS/worktree规则查空间与现有占用。依然按当前仓库 AGENTS、testing-guide、FlashCS6自动化编译说明执行机器/仓库锁、目标归属及恢复规则。云端冻结材料不覆盖开发机后续更新的操作约束。

若生产源已变化，wrapper会拒绝通过。先比对变化、更新模型/夹具冻结身份并复跑；没有绕过开关。不要只改manifest hash让新版本“看起来一致”。文档或研究工具提交可以存在，冻结生产闭包须相同。

在包目录先运行：

```powershell
python -m unittest discover -s tests -v
python run.py --repo C:\dev\CrazyFlashNight --out C:\research\cfn489-offline --skip-benchmark
python native\check_payload.py --repo C:\dev\CrazyFlashNight --out C:\research\cfn489-static
```

预期为44项单测、416主样本、14项E3/E4检查、27项变形检查及0个意外失败。原生静态回执预期57/57，但静态通过不代表可编译。

## 3. 一批原生事实与几何核对照

```powershell
powershell -NoProfile -File C:\research\chain489\native\run-chain-ballistics-489.ps1 `
  -Repo C:\dev\CrazyFlashNight -Out C:\research\cfn489-native -Mode Prepare

powershell -NoProfile -File C:\research\chain489\native\run-chain-ballistics-489.ps1 `
  -Repo C:\dev\CrazyFlashNight -Out C:\research\cfn489-native -Mode Run -TimeoutSeconds 900
```

Prepare只安装四个测试专用文件；Run才调用既有focused入口。已有不同内容一律不覆盖，四个测试文件会保留复跑。`scripts/TestLoader.as` 的临时覆盖/恢复由现役runner负责；未知scratch、marker或锁按该runner规则恢复，不删锁、不杀未知Player/CS6、不盲目重试。

本夹具使用新的测试域，不请求放宽native-host allowlist，不打开SkipCompile/AutoStop/OwnedHost选项。真实GUI编译、Compiler新鲜0/0、完整run_id与行为摘要是必要证据。异步计时完整结束才输出Complete；不要把Prepare回执或旧flashlog当成功。

### 必看结果

| 用例 | 当前源行为预期 | 不一致时怎样处理 |
|---|---|---|
| E1 X300/Z242 | D4命中tick7/8；D5 tick8；D9空。D9 XY tick10、Z tick12才放行 | 优先核首帧调度、真实模板与投影；修模型，不强迫生产符合旧预测 |
| E2 斜射 | 旧推进44.721360，新出生投影55.901699；真实空白MC显示X约40/50 | 核explicit速度、xmov、rotation、渲染更新相位 |
| E3 点地 | 空场tick10出生5；无关Z拒绝靶tick3出生2；组最终释放 | 核空窗入口、shouldDestroy移动前后、对象生命周期与计时器 |
| E4 镜像 | 右近/左远先领取4；12→16后退场；整发可达第7次12、第8次16 | 核靶缓存排序、来源系数、actualScatterUsed与严格大于门 |
| C10 NULL | 预算1、HP0、hit1、旧hook0、盾调用0 | 勿与 `_raySettleProbe` 的真正null混淆 |
| C10 MISS/盾/kill | 预算/actual-hit/HP/盾/事件分别可辨；源公式与受控fixture一致 | 失败先定位账本层，不直接调伤害数值 |
| 原生参考/sweep | 同一出生表、同一有效life、同一目标下数量完全一致 | 先定位数值、排序、端点/多发，再测性能 |

实例和模板都是空白测试世界。真实对象模板、组/BQP/运动/伤害链被调用；目标缓存、地图、闪避状态、盾容量、显示数字等有受控替身，不能用这批结果代替整个游戏验收。

### 回执验收

输出目录每次新建唯一子目录：`receipt.json`、`runner-output.txt`、验证后的`observations.jsonl`、`flashlog.txt`、`compile_output.txt`、`compiler_errors.txt`。wrapper会检查同一完整Start/Complete块，所有JSON的schema/suite/run_id/runtime一致，RESULT全部true，汇总匹配，PERF恰好360条。

读真实 `runtime_version/player_type`。若不是major20，回执明确为`NOT_FP20`，只认可观察到的AVM1宿主。CS6内置TestMovie不会自动成为FP20证明。游戏整帧、nativebridge和GC仍保留未测。

## 4. 性能结果如何影响选择

原生夹具四负载：空场、5颗散射/8靶、5颗/128靶、64颗/128宽靶；18轮、前2轮预热、五lane轮转。每回调一条lane，计时包含sweep prepare+query；A/A测相同基线噪声。当前只测核，不是游戏完整帧。

先看零毫秒比例、A/A波动和极值，再解释A/B；不能把getTimer的0ms当免费，也不能移用Python倍率。明确记录单组、单元、候选、精查数和排序比较次数。宽靶最坏精查p=64是实质成本，不允许截断前8颗以获得漂亮分数。

能改变推荐的最小扩展是**测试专用真实组帧泵**：相同真实出生计划和随机输入，保留池化、渲染、靶缓存、回收，比较组自身与整帧P50/P95/P99，记录acquire/release和峰值活动组/单元、积压、能观测的GC。云端已给算法核；这一步需要原生调度与消费者，不能由脚本模拟替代。

如果5颗小组的直接有限扫描明显更便宜，选择已验证的简单路径，不为统一架构强推索引。若索引常态与尾部预算都成立，再决定小组/同射线/一般散射的最少分流。暂不建设多套长期并行的运行时框架。

## 5. 生产实现前还缺哪些实验

以下项目尚未执行；其中地图/取消整合也未由本原生suite完整实现，不会让已有成功行覆盖它们：

1. 真实collisionLayer薄墙、墙前/后靶、跨帧越墙、点地、按L∞定义超程；确认有效life的生成早于单位结算。
2. 自然到界尾部/待发是否继续，以及主动整组取消是否清空两者；不允许取消后未来补弹复活。
3. 真正取消区域触发反弹/换发射者，检查显式运动闭包与组/显示方向同步；直接调用handleBounce只定位接口风险。
4. 对象/MC/native三条消费者，≤64现役直算与大组聚合；真实pause/resume和跨场景回收。
5. 同体驻留、离开重入、前后排/左右镜像/乱序、稳定同刻决胜；冻结预算下接入候选后实际HP、盾、附伤和事件差。
6. 原装M134和实际改装的真实计划戳、玩家运行包与原反馈场景；不能用D4次穿反事实代替原装体验。

现役回归入口只按改变涉及面选择：纵穿 `scripts/run-vertical-pierce-coverage-tests.ps1`；横向 `scripts/run-shotgun-pattern-tests.ps1`；联弹生命周期 `scripts/run-chain-aggregate-tests.ps1 -Lifecycle`。最后一个不加`-Lifecycle`跑的是另一套聚合测试。保持原13/27、驻留/越限断言为基线；有意变更则列迁移差异，不能改断言来掩盖变化。

## 6. 后续生产施工和回退

建议开独立生产单，先做已证实的位移/时序接点，再在测试适配器中接几何候选，最后单列任何平衡变更。最小相关点：联弹管理、ChainUnitManager/ChainVisualBridge、BQP窗口/相位/顺序、必要的工厂/运动状态重绑定。无需预设重写碰撞器或横纵类合并。

三类变更分别提交、分别验收和回退。研究候选始终可从测试入口移除；新增四个测试文件只在确认本包hash及当前无人占用后按确切路径移除。不要使用宽泛清理命令删除其他人的测试或证据。未得原生结果，不合并、不发布、不关闭#489。

最终交回：原生receipt与原始日志、准确宿主版本、输入构建身份、A/A和各lane原始样本、每个不一致的最小输入、选择结论及未覆盖项。玩家问题修复需另有实际构建和实战证据。
