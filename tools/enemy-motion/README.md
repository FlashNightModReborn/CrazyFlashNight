# 敌人特殊位移源码差分回归

本目录随 #521 生产候选保留为离线回归校验器。测试提取当前仓库的 `GroundTargetMotion`、冻结基线的敌人攻击移动包装器、
`Mover.move2D` 和兽王虎真实 `onClipEvent(load)` 方法体，在 Node 中执行有限语法转写；连续矩形相交 oracle 独立实现。
这里的 PASS 是源码合同证据，CS6/FP20、原生时间轴、显示深度及实际战斗旅程仍需本机验收。

## 复跑

包含资产不变合同和审计正负控的集中入口（另需 Python 3 / lxml）：

```sh
node tools/enemy-motion/run-checks.cjs --output /absolute/evidence/cfn521-focused
```

原生夹具和三种诊断资源副本见 [native/README.md](native/README.md)。
全仓分母审计及增量门见 [enemy_motion_README.md](../swf-audit/enemy_motion_README.md)。
集中入口只运行定向回归，不自动重扫全部资产。

仅需 Node（无第三方依赖）与 Git；冻结输入 commit 必须在当前检出中可读取。默认基线为
`bb9f497808c444c57f08a61e6edd1de32019e3b8`，也可用 `--baseline` 显式指定，并保留结果中的输入身份。

```sh
node tools/enemy-motion/test-adapter.cjs
node tools/enemy-motion/differential.cjs --output /absolute/evidence/differential.json
node tools/enemy-motion/candidate.cjs --output /absolute/evidence/candidate.json
```

可以从任意目录执行工具绝对路径并传 `--repo /absolute/CrazyFlashNight`；工具不改生产源码、不编译 SWF、不读取玩家存档。
结果目录必须在仓库外或已忽略的研究目录中，不把批量原始数据作为生产资源提交。

`differential.cjs --replay /absolute/cases.json` 接受一个或多个固定几何输入，字段为
`id,x,z,targetX,targetZ,facing,bounds,walls`；`walls` 中每项为 `[xmin,zmin,xmax,zmax]`。
失败重放仍使用独立 oracle，不按失败结果重写参考值。任一非预期断言失败返回非零退出码。

## 比较对象与证据边界

| 对象 | 执行来源 | 判定用途 |
|---|---|---|
| 旧版 | 冻结 XFL 的真实 load 脚本、敌人包装器、Mover 方法体 | 证明条件性反例及部分提交，不能证明现场唯一根因 |
| A0 | 对旧脚本仅替换绝对距离公式，其余方法体保持 | 证伪“只改公式已足够” |
| A1 局部最小补丁 | 独立实验前置有限数值、双方存活、起点/目标/落点地图域及每轴 768px 守卫，再执行 A0 的真实旧写入链 | 实际比较局部公式 + 最小安全修补；验证其能挡住域外输入，但仍会穿过内部墙、发生 Z 写入后 X 拒绝 |
| B | 冻结 `captureTarget` + `followAxes` | 比较现役 X→Z 入口，检验机械复用的路径语义改变 |
| C 原型 | 冻结身份检查 + 真实 `tryCommitAxes(...,false,...)` | 比较复用 Z→X 提交的几何与工作量，不代签最终候选 |
| 最终候选 | 工作树真实 `beginEnemyAction/followEnemyAxes/endEnemyAction` | 独立验生产入口、实例/动作所有权、故障注入、普通入口负控 |

关键反例包括：目标跨身后四段几何发散、有限墙环外空白、Z 写入后 X 拒绝、两轴顺序不等价、
薄墙与采样相位、失效目标/旧动作/同名重建、并发外力、合法浮空、collision revision 变化和重入。
最终候选测试还故意移除身份/提交门或交换轴序，确认负控能暴露回归。

A1 由 `local-minimum.cjs` 的 `buildLocalMinimumBody(legacyLoadBody)` 生成合法 AS2 load 内层语句，
输入是冻结 load 的花括号内部，输出不带 `onClipEvent` 包装。`differential.cjs` 对同一生成体擦除类型后执行；
原生诊断副本可直接复用生成体。它未改生产代码，也未复制一套完整移动器。
`preconditions-pass-legacy-attempted` 只表示前置守卫通过并调用了旧写口，不能解释为两轴事务成功。
A1 在起点、目标、最终点均合法且无碰撞的输入上仍能穿过中间墙；这直接否定该小补丁足够的主张。
该结果不证明所有完整局部补丁不可行或更慢。若继续为局部方案补齐路径、事务、合法高度、动作代际及 revision，
应另外比较它与现役共享提交机制的实现/维护成本，不能把 A0/A1 反例冒充完整局部方案的性能结论。

采样并非连续碰撞的精确实现。训练和留出矩阵使用宽高至少 2.5px 的矩形，适用域仅是脚点沿两条轴段运动；
独立薄墙扫描保留小于 2px 的漏检，不将固定采样宣称为数学无遗漏。不得据此新增全局角色体积扫掠合同。

## 成本解释

报告分别列实际 hitTest、所跟踪 MC 属性读写、AABB/深度调用、源码方法调用层数，以及返回的动作上下文对象数量。
基线比较的函数计数覆盖已提取的 GroundTargetMotion 与 Mover 方法；深度是各受测类内部最大嵌套，
不包含测试夹具时间轴包装器或 A1 生成体调用，不能据它比较完整 AVM1 调用栈。
这些是测试夹具观测到的工作量，不能换算 AVM1 指令或毫秒。请求上下文复用不证明下游 AABB/Dictionary 无分配。
同帧 1/4/12/24/48 个请求按实际工作计数；每请求上界不等于全场景恒定帧预算。
单次长路径比旧终点检查昂贵，需由本机整帧 P50/P95/P99、GC 与实际触发率决定是否接纳。

`source-adapter.cjs` 复用现役 `tools/test-ground-navigation.js` 的方法体提取思路，并加强注释/字符串边界处理。
类型擦除只覆盖本模块的有限语法；不会模拟 AVM1 的非有限值比较怪癖、MovieClip 同路径重绑、时间轴相位、native getter 或 GC。
输入源、方法体与工具哈希随回执保存；原生未运行项目明示 `NOT_RUN`。
