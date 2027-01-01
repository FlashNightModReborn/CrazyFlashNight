# UnitAI 单位 AI 系统 — 长期路线图

**文档角色**：UnitAI 内部结构、离线仿真与整体单位 AI 长期演进路线（覆盖人形怪、佣兵、普通怪物与常规战宠）。真实 Flash A/B、参数热调和真实关卡战斗切片的实验契约以 [佣兵 AI 真实战斗标定与关卡试炼](../../../../../../../docs/佣兵AI-真实战斗标定与关卡试炼-设计-2026-07-16.md) 为准。

**最后核对代码基线**：commit `31800f6a79`（2027-01-01，补充 Phase 4 整体单位 AI 统一架构设计与 `EnemyBehavior` / 战宠收口规划）。

## 现状总览

76 个 .as 文件（含测试与 `Custom/` 专属行为），以 HFSM + Utility AI（人形/佣兵）与轻量 HFSM（常规敌人/战宠）双轨并存：

```
UnitAI/
  BaseUnitAI.as              ← 工厂入口（根目录另含 EnemyPauseMovementTest.as）
  core/     (4)              ← 纯数据 + 环境抽象（零行为类依赖）
  combat/   (14+1+17+10=42)  ← 战斗决策引擎 + 评分修正器 + 策略 + 攻击元数据
  behavior/ (14)             ← 具体单位行为实现（含 HeroUnarmed* 与 StoryHumanoidBehavior）
  Custom/   (14)             ← 特定单位/阵营定制行为
```

## Phase 1: 结构重构 [已完成 2026-04-11]

**目标**: 纯结构变更，零可观察行为变更，为 Phase 2 测试基建铺路。

**产出**:
1. **AIEnvironment 静态门面** — `_root` 访问的唯一入口，全局依赖收敛到 1 个文件
2. **UnitAIData 数据聚合** — 15 个聚合字段，AIContext.build() 零 MC 直读
3. **ThreatAssessor** — 从 ActionArbiter 提取的威胁评估（retreatUrgency/encirclement/spatial）
4. **AmmoHelper** — 弹药比共享计算，消除双实现漂移
5. **全部 _root 隔离** — UnitAI/ 内仅 AIEnvironment.as 包含 `_root`
6. **三层目录** — core/ + combat/ + behavior/，非人形怪 AI 只需 import core/

**Phase 1 未做（明确边界）**:
- MC 写入未收敛（6+ 文件直接写 MC 属性，engage wantFire 读写契约需 Phase 2 先解耦）
- `self._x/方向/待机` 等单位位置仍从 MC 直读
- corneredAggression 仍在 ActionArbiter（依赖 _prepareContext 时序）
- 无 AS2 单测框架（但已具备 Python L1 离线仿真）

---

## Phase 2: 离线调优 + 移动行为优化 [计划中]

### 2.1 核心痛点

**移动行为是当前最大短板**：
- 佣兵很难顺滑溜边，边界附近行为生硬
- 容易被堵死在墙角，脱困逻辑触发延迟且方向选择不够智能
- MovementResolver.applyBoundaryAwareMovement 的多级脱困策略（Phase 0 障碍探测 → Phase 1 X 轴检查 → Phase 2 Z 注入 → Phase 3/4 输出）在简单场景工作，但复杂地形下探测窗口、脱困持续帧、方向优先级等参数难以靠体感调优
- 撤退时的掩护射击 vs 移动优先级平衡（RetreatMovementStrategy 五重门控）

### 2.2 离线仿真路线（基于 mercenary-ai-sim 经验）

`tools/mercenary-ai-sim/` 已验证了离线仿真的可行性：
- Python 碰撞检测（shapely）替代 Flash hitTest
- 批量统计（出口率/平均帧数/卡死率）替代体感评估
- 对抗地图（14 种恶意模式）替代人工构造测试场景
- matplotlib 轨迹可视化替代肉眼观察

**Phase 2 扩展方向**：

#### A. 战斗移动仿真器 (`tools/combat-movement-sim/`)

**当前状态**：已落地，可直接运行 `python tools/combat-movement-sim/run_sim.py --baseline|--chase|--compare`
- 已和当前 AS2 `MovementResolver` 主常量重新对齐：`probe = speed * 5`、`noProgress >= 2`、脱困窗口 `24/36/48`
- 静态撤退场景（9 个）当前基线可达 `success_rate = 100%`
- 动态追逐场景（7 个）当前默认基线已提升到 `3/7`
- 已补入三类状态化近似：**ThreatAssessor 16 帧 pressure 采样**、**EngageMovementStrategy 脉冲式 Z 走位**、**count-first dominantSide / safeX 修正**
- 当前这套默认基线已救回 `chase_pack_open`、`chase_pack_corridor`、`chase_pack_obstacles`
- 当前 compare 内置的是**历史追逐候选包**；在新默认基线上已不再增加通过场景，且会回退部分静态图，因此只保留作回归参考
- 当前默认基线仍失败的红场景为：
  `chase_pack_corner`、`chase_pincer_lane`、`chase_edge_reentry`、`chase_swarm`

从 mercenary-ai-sim 的非战斗寻路扩展到战斗期间的移动决策：

| 维度 | mercenary-ai-sim (已有) | combat-movement-sim (现状) |
|------|------------------------|---------------------------|
| 移动目标 | 门（固定点） | 目标单位（动态/静止） |
| 决策逻辑 | Thinking/Walking/Wandering | Retreat + 多敌追逐压力近似（Threat/Engage surrogate） |
| 碰撞处理 | is_point_valid | applyBoundaryAwareMovement 全套 |
| 关键参数 | idle/walk/wander 时长 | margin、probe、脱困窗口、encirclement/edgeEscape 阈值 |
| 评估指标 | 出口率/超时率 | 卡死率/溜边平滑度/角落逃脱时间/最小敌距/被抓率 |

**核心模块**:
1. `movement_resolver.py` — 复刻 MovementResolver.applyBoundaryAwareMovement
   - Phase 0: blockedAhead + noProgress + stuck 三触发器
   - edgeEscape → X优先对角 → 纯Z滑行 → 反向退步 → pushOut 兜底
   - 脱困窗口递增机制
2. `combat_sim.py` — 撤退/追逐主循环，含多敌威胁中心、16 帧 pressure 采样、脉冲式 strafe、safeX/edgeEscape 近似、PackEscapePlanner 承诺窗口
3. `param_scanner.py` — 参数网格搜索 + 综合评分排序
4. `scenario_gen.py` — 对抗场景生成器
   - 墙角陷阱（三面封闭 + 敌人堵口）
   - 狭窄通道对冲
   - L 形/U 形拐角追逐
   - 多敌包围 / 双侧夹击 / 贴边再入场
5. `visualize.py` — 轨迹绘制 + 对比图输出

**数据源充足的理由**:
- MovementResolver 330 行，逻辑完全自包含（只依赖 UnitAIData + Mover 的碰撞探测）
- 边界距离（bndLeftDist/bndRightDist/bndUpDist/bndDownDist）是纯数值
- 脱困状态（_unstuckUntilFrame, _noProgressCount, _probeFailCount）是纯数值
- 碰撞探测（Mover.isDirectionWalkable）可用 shapely 精确复刻
- 已有 14 种对抗地图生成器可直接复用

#### B. 参数扫描框架

```python
# 示例：扫描 MovementResolver 的关键参数
param_grid = {
    "margin": [60, 80, 100, 120],
    "probe_speed_mult": [4.0, 5.0, 6.0],
    "unstuck_base_window": [12, 24, 36, 48],
    "no_progress_threshold": [2, 3, 4, 5],
    "encirclement_evade_threshold": [0.2, 0.25, 0.35],
    "edge_escape_margin": [60, 80, 100],
    "pressure_dominance_ratio": [1.05, 1.15, 1.3],
    "pack_escape_window": [12, 20, 28],
    "threat_sample_interval": [12, 16, 20],
    "kite_x_threshold": [160, 180, 220],
    "evade_nearby_count": [1, 2, 3],
    "strafe_gap_base": [8, 12, 16],
}

# 每组参数跑 N 次 × M 个场景 → 统计指标
metrics = {
    "stuck_rate": "卡死超过 3 秒的比例",
    "corner_escape_frames": "角落脱困平均帧数",
    "edge_smoothness": "溜边轨迹的方向变化频率（越低越平滑）",
    "caught_rate": "动态追逐被抓比例",
    "avg_min_enemy_dist": "动态追逐最近敌距（越高越好）",
}
```

#### C. 调优结果回写 AS2

离线找到的最优参数 → 直接更新 MovementResolver.as 的常量：
- `MARGIN` (当前硬编码 80)
- 脱困窗口基数 (当前 24/36/48 三档)
- noProgress 阈值 (当前 2)
- probeFailCount 触发值 (当前 3)
- probe 距离倍率 (当前 `speed * 5`)

#### D. 下一阶段离线重点：ThreatAssessor + EngageMovementStrategy

在 `MovementResolver` 几何层已能稳定复现之后，下一阶段不再只盯脱困常量，而是校准：
- `ThreatAssessor.scanRange / nearbyRange / encirclement` 对多敌压力的判定口径
- `EngageMovementStrategy.safeX / edgeEscapeX / enemyDominantSide` 的选边逻辑
- `HeroCombatModule` 的走打合成在多敌压力下何时应让位给纯移动
- 若继续推进离线层，优先级应转向**更完整迁移 EngageMovementStrategy / HeroCombatModule 组合逻辑**，而不是继续堆局部启发式
- 当前默认基线已能覆盖 `open / corridor / obstacles` 三类动态追逐；继续突破需要补“绕最近敌人的缺口突围”和“走打冲突裁决”

优先吃掉的红场景：
1. `chase_pack_corner` — 角落多敌压迫下仍缺少更完整的逃逸-重定位组合
2. `chase_pincer_lane` — safeX 已接近正确，但仍缺“绕最近敌人的缺口突围”组合
3. `chase_edge_reentry` — 贴边出生后“回场内”与“重新加速脱离”之间仍会断档
4. `chase_swarm` — 无安全区蜂群场景仍需要更强的全局缺口规划/持久生存策略

### 2.3 MC 写入解耦（Phase 2 后期）

前置条件：离线仿真稳定后，再做代码层面的解耦。

- **ActionCommand** — arbiter.tick() 的输出从直写 MC 改为返回命令对象
- **ActionApplier** — 集中执行 MC 写入（`self.动作A/B/左行/右行/上行/下行`）
- 解耦后 arbiter.tick() 可在离线环境零 MC 运行，仿真覆盖面从"移动"扩展到"完整决策"

### 2.4 测试框架

人形预警与试验分组核对至 commit `25f59930dd4bf4d4f9f88de7a7122c66638f04b8` 后的本地施工。对于轻弹幕退避、起手打断和技能冷却串号，先看[人形战斗 AI 的预警和标定](../../../../../../../docs/人形战斗AI-预警和标定.md)。当前具备预编译的局间对照、首个判断分歧与逐帧回应记录。队友指令和队伍分工仍单独授权。

诊断开关已有局部 AS2 回归入口 `scripts/run-ai-diagnostics-tests.ps1`：真实评分/选择管线、受控随机源与武器 DPS 缓存时点；默认日志 OFF，按需启用。这一专项只证明诊断等价性，不代表下面的完整 AI 测试框架或战斗 A/B 已完成。

基于 Phase 1 的 AIEnvironment mock + UnitAIData 聚合字段：

```
测试层级:
  L1: 离线仿真（Python，秒级反馈，参数扫描）  ← Phase 2 重点
  L2: AS2 单元测试（mock AIEnvironment，帧级验证）
  L3: 真实 Flash A/B（下一局生效的白名单参数注入 + 预编译 pipeline/profile 选择）
```

L3 明确不建设任意 AS2 源码/函数/class 热替换。结构性策略变更仍正常编译发布；同一 Flash 会话通过每局重建 actor/ActionArbiter 消费新参数，避免频繁重启并保持样本可复现。局中 live mutation 只供人工诊断，发生后该局不得进入统计。

---

## Phase 3: 量化评估 + A/B 测试 [设计已收敛，待分片施工]

### 3.1 A/B 测试基建

施工不再要求 Phase 2 全部结束后一次性启动。按独立切片推进：

1. 斗兽干净场支持固定人形佣兵构筑与 profile/pipeline 消融。
2. 先做策略消融，再对有贡献或疑似失调的模块做粗参数扫描，最后才做小规模组合。
3. DecisionTrace 保留诊断职责；批量统计另采结构化局内聚合，避免解析长日志字符串。
4. 候选通过竞技场同构 A/B 后，再进入真实关卡单 SubStage 战斗切片验证地形与波次泛化。
5. 完整“佣兵代理主角”不属于本 Phase，任务导航与交互语义另立项目。

实验冻结字段、分类口径、热调边界、遥测最小集和止损门统一见上述设计 ADR，本文不复制第二份真源。

### 3.2 量化指标体系

| 维度 | 指标 | 数据源 |
|------|------|--------|
| 移动质量 | 卡死率、溜边平滑度、角落逃脱时间 | 离线仿真 + MovementResolver 日志 |
| 战斗效率 | 有效战斗时间比、DPS 利用率 | ActionArbiter 决策日志 |
| 行为表现力 | 人格分化度、决策多样性 | Boltzmann 分布熵 |
| 系统健壮性 | NaN 级联率、状态机死锁率 | 防御性断言 |

### 3.3 人格系统增强

基于 A/B 数据的人格参数校准：
- 勇气/反应/healEagerness 等参数对行为的实际影响量化
- 个性化移动风格（激进冲锋 vs 保守溜边 vs 闪避优先）
- 武器偏好与站位的协同调优

---

## Phase 4: 整体单位 AI 统一架构设计（人形 / 怪物 / 战宠收口）[规划中]

### 4.1 合并背景与反碎片原则

截至基线 `31800f6a79`，`BaseUnitAI` 将全仓战斗与非战斗单位拆成彼此割裂的行为分支：

| 行为分支 | 服务对象 | 移动/寻路能力 | 威胁/撤退/保距能力 | 现存代表问题 |
|---|---|---|---|---|
| `HeroCombatBehavior` + `combat/` | 自主佣兵、主角模板人形怪（含尾上世莉架、文天等） | `MovementResolver` 边界脱困 + 进展检测，未接 A* 全局寻路 | 有 `ThreatAssessor` / `Retreating` / `EngageMovementStrategy` | `#507` 非佣兵人形怪低紧迫度残血撤退挂机；定制人形怪缺少统一画像 |
| `StoryHumanoidBehavior` | 剧情/概率型人形单位 | 依赖主循环局部移动 | 简化决策 | 仅服务特定剧情模板 |
| `MecenaryBehavior` | 基地/待雇佣佣兵 | 有 A* 网格寻路与 L 型检测，缺 `MovementResolver` 进展检测与局部脱困 | 非战斗分支 | `#516` / `#572` 复杂障碍下原地踏步 |
| `EnemyBehavior` + `CombatModule` | 普通怪物、**常规非主角模板战宠**（黑白女仆、摇滚公园、军阀单位等） | 无 `MovementResolver`，无 A*，仅按 `xdistance/zrange` 输出四向键 | 仅 `Chasing / Idle / Wandering` 三态，无威胁评估、无保持射程、无残血/击飞后撤退 | 原 `#619` 偏远程战宠主动贴身打近战、残血或被击飞落地后不拉开支援 |

**架构裁决**：不再针对单一身份（例如仅在战宠分支或按阵营硬编码）堆砌局部保距/撤退补丁。原 `#619` 反馈的远程战宠保距、残血与击飞恢复后撤离支援、防卡边/折返兜底，本质上与 `#516`（统一移动求解器与寻路基建）及 `#507`（撤退退出条件修复与单位差异化 AI 归属）共享同一套底层基础设施，统一并入本 Phase 设计与分片施工。

### 4.2 三层统一目标架构

1. **底座层 — 统一移动求解与寻路基建（承接 `#516` / `#572`）**
   - 将 `MovementResolver`（边界感知、实际位移投影进展检测、递增脱困窗口）与 `MecenaryBehavior` 侧的 A* 路径/动态障碍网格收敛为共享移动求解能力，同时服务待雇佣佣兵、战斗佣兵、普通怪物与常规战宠。
   - 所有依赖“拉开距离 / 撤离危险位”的行为必须经统一移动求解器落位，从机制上保证无安全撤离路线时不反复折返、不卡死墙角、不无限后退。

2. **战术能力层 — 可组合的定位、威胁与撤退模块（承接 `#507` + 原 `#619`）**
   - **交战定位与射程保持（Positioning / Kiting）**：按单位实际可用招式与战术定位（近战贴身 / 中远距拉扯 / 混合型）驱动期望交战距离，**不按阵营全量一刀切**；偏远程单位在具备可用远程招式时优先维持有效射程并拉开过近距离，同时保留有明确用途的近战反制，不粗暴禁用近战。
   - **统一威胁评估与撤退状态机（Threat & Retreat）**：
     - 先修复 `#507` 暴露的 `HeroCombatBehavior` 低紧迫度残血死锁与非佣兵退出保护缺口；
     - 将“残血低于可配置最大 HP 比例”及“被击飞落地恢复到可行动状态”抽象为统一撤退/重定位触发器，支持脱离危险位置后切回远程支援，且所有具体 HP 阈值、安全距离与超时窗口均参数化可调；
     - **显式兜底契约**：墙角无安全撤退路径、超时或当前无可用远程招式时强制退出撤退并就地反击/近战接敌，杜绝挂机或边界抽搐。
   - **非目标隔离**：近战定位单位默认不启用远程保距与击飞后退策略，保持既有近战接敌手感不变。

3. **装配层 — 数据驱动的单位 AI 画像（Profile / Role）**
   - 收敛 `UnitAIInitializer`、`BaseUnitAI` 与单位数据配置的装配优先级，将“身份归属（敌方 / 友方 / 战宠 / 佣兵）”与“战斗战术画像（近战 / 远程支援 / 混合 / 定制人形怪）”解耦；
   - 黑白女仆、摇滚公园及军阀系中确属偏远程的单位以画像/参数声明而非阵营特判接入；尾上世莉架、文天等定制人形怪同步归口到同一画像体系（承接 `#507`、`#56`）。

### 4.3 分片施工顺序与验收门

1. **Slice 1 — 移动求解与寻路底座统一（`#516` / `#572`）**：统一移动求解接口并先解决待雇佣佣兵卡障踏步，补齐 `EnemyBehavior` 可复用的边界/脱困移动入口。
2. **Slice 2 — 撤退退出保护与可复用生存策略（`#507`）**：修复非佣兵人形怪残血撤退挂机，将撤退触发/退出门（墙角、退路不足、超时、无远程兜底）抽象为可共享策略。
3. **Slice 3 — 常规怪物与战宠接入战术定位与撤退支援（承接原 `#619` 验收项）**：
   - 为 `EnemyBehavior / CombatModule` 接入可选的战术定位与撤退/保距模块（默认关闭以保证近战单位零回归）；
   - 按原 `#619` 验收矩阵实机验证白女仆等远程代表单位：正常交战保持距离、敌方贴身拉开、残血撤离后远程支援、击飞落地恢复脱离、贴墙无路可退兜底，并对照一只近战战宠确认行为未受影响。
4. **Slice 4 — 定制单位画像扩展与量化验收（`#507` 后续 + `#56`）**：为高优先级定制人形怪与候选远程战宠分批挂接画像，纳入 Phase 3 A/B 标定与实机回归。

---

## 关键文件索引

### core/ — 纯数据层
| 文件 | 行数 | 职责 |
|------|------|------|
| AIEnvironment.as | ~140 | _root 访问唯一入口 |
| UnitAIData.as | ~420 | 数据黑板 + 聚合字段 |
| AIContext.as | ~220 | 每 tick 快照（零 MC 直读） |
| BaseUnitBehavior.as | ~50 | 行为基类（暂停检查） |

### combat/ — 战斗决策引擎
| 文件 | 行数 | 职责 |
|------|------|------|
| ActionArbiter.as | ~480 | Utility AI 主控（collect→filter→score→select） |
| ActionExecutor.as | ~370 | 动作执行 + commit 契约 |
| ThreatAssessor.as | ~110 | 威胁评估（retreatUrgency/encirclement） |
| MovementResolver.as | ~330 | **边界感知移动（Phase 2 / Phase 4 重点统一目标）** |
| WeaponEvaluator.as | ~440 | 武器切换评估 |
| DecisionTrace.as | ~450 | 决策日志（4 级详细度） |
| PipelineFactory.as | ~290 | 评分管线 + 策略工厂 |
| combat/data/ | 1 文件 | 攻击资产元数据（`AttackAssetMeta.as`） |
| combat/scoring/ | 17 文件 | 评分修正器（Boltzmann 前） |
| combat/strategies/ | 10 文件 | 候选策略 + 过滤器 |

### behavior/ — 单位行为
| 文件 | 行数 | 职责 |
|------|------|------|
| HeroCombatBehavior.as | ~400 | 英雄/佣兵 HFSM 主循环 |
| HeroCombatModule.as | ~470 | chase/engage 子状态机 |
| HeroUnarmed*.as + LegacyUnarmedSkillChance.as | 6 文件 | 空手人形怪专用行为与技能脑 |
| StoryHumanoidBehavior.as | ~200 | 剧情/概率型人形单位行为 |
| MecenaryBehavior.as | ~540 | 佣兵非战斗行为（寻路/溜边） |
| EnemyBehavior.as | ~415 | 敌人与常规战宠根状态机（无 Utility AI） |
| CombatModule.as | ~260 | 敌人与常规战宠战斗子状态机 |
| PickupModule.as | ~180 | 拾取物寻路 |

### Custom/ — 专属定制行为
| 目录 | 规模 | 职责 |
|------|------|------|
| Custom/ | 14 文件 | 特定兵种/战宠/Boss 专属行为实现 |

---

## 已有离线工具

| 工具 | 位置 | 状态 | 用途 |
|------|------|------|------|
| mercenary-ai-sim | tools/mercenary-ai-sim/ | 已验证 | 非战斗寻路离线仿真 + BFS 对比 |
| combat-movement-sim | tools/combat-movement-sim/ | 已落地（需持续对齐 AS2 基线） | 战斗移动离线仿真 + 参数扫描 + 动态追逐对抗 |

---

## 修改历史

- 2026-04-11: Phase 1 完成（Step 1-6），创建本文档
- 2026-04-14: combat-movement-sim 与当前 AS2 基线重新对齐；补充动态追逐红场景与下一阶段离线重点
- 2026-04-14: 引入加权压力判定与 PackEscapePlanner；确认当前 heuristic ceiling 约为动态追逐 3/7
- 2026-04-14: 引入 ThreatAssessor 采样滞后与 EngageMovementStrategy 脉冲走位近似；默认动态追逐基线提升到 3/7，旧 candidate 包退化为回归参考
- 2026-07-16: 接入佣兵 AI 真实战斗标定 ADR；L3 从笼统“游戏内热替换”收敛为下一局白名单参数注入，Phase 3 固定为消融→粗扫→组合→真实 SubStage 泛化验证
- 2027-01-01: 新增 Phase 4 整体单位 AI 统一架构设计，将原 #619 远程战宠保距与残血/击飞撤离支援诉求与 #507/#516/#572/#56 收口至同一演进路线，并同步当前 HEAD 文件结构索引
