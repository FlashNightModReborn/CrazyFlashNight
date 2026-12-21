# CFN-525 证据口径与适配器忠实性

本页基于冻结 commit `7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e`。
最终适配器 SHA256 `fe12cdc0e3ba4466bf2a9aa552a9a24d651d06c46227ad974533a78b1812c9bb`。
完整独立审阅见 [ADAPTER_REVIEW.md](ADAPTER_REVIEW.md)。

## 分层

| 层次 | 实际执行/输入 | 可声称什么 |
|---|---|---|
| 冻结真配置/资产 | M134、磁稳材料、弹种、普通弹三个XFL、真实AS2文件 | 文件事实与版本；不是已运行SWF |
| 源方法执行 | Node/vm擦除AS2类型，运行选定原方法体 | 明列数值域/端口内的源码语义 |
| 受控端口 | 单位对象、身份变换、矩形地图、目标列表、线性队列 | 实验条件，不是全引擎等价 |
| 候选 | clamp/center/birth/strict及组合 | 对单因素的受控替换，没有生产修改 |
| 独立参考 | X/H/Z连续交区间、墙/地面/射程、另一套多边形裁剪 | 不依赖候选选点的几何参照 |
| 原生 | 未编译、未使用CS6/FP20/开发机 | 全部NOT_RUN |

## 真源执行与转写边界

执行了 UnitUtil、GunPoseMath、TacticalAimController、WeaponFireCore瞄准方法、LinearBulletMovement、HalfPierceBudget、ChainGroup路径/纵深、PolygonCollider、NormalBulletLifecycle、原联弹生成/更新/组装/渲染函数、LinearCongruentialEngine.randomOffset。
普通弹另解析XFL名义area，执行ShootingAngleCalculator、sampleScatterOffset和Factory实际朝向表达式。

并未完整执行BulletQueueProcessor和BulletFactory。队列宽相代数和遍历是明示转写，显式保持已审左射顺序和边界；full HP、MISS、免伤、命中预算扣减、销毁回调均不在主几何循环内。
`contacts`至多记录每目标首次机会，接触后不消耗实际整发预算，因此尤其不能把多目标列表解释为生产全部受击者。

真实目标为当前控制输入盒。候选将一次取框计为displayQueries+1、属性袋+1，但没有伪造执行Flash getRect。
普通弹名义框约10×10，世界AABB用四角仿射端口；FP20的twip量化/实际加载素材/显示层级未测。
联弹多边形仍用原固有25×25代理，与初始化长盒是两个数据结构。

`projectionAvailable`只说明受控投影可计算；`emitted`固定为`NOT_RUN`。姿态标记分固定控制与真GunPoseMath方法体+控制变换。
无指针/键盘优先的非投影状态不能解释为“游戏没有射击”，实际回退由既有事务源测试覆盖。
碰撞拒绝分Z、XY、Polygon、path；最终reason仅为退场分类，不可以掩盖先前PATH_BLOCKED。应读trace/pathChecks。

## 已发现并修正的最早差异

| 差异 | 影响 | 最终处理 |
|---|---|---|
| 联弹初始化错误地按25×25 | 第一帧代理中心和早期接触错位 | 从实际注册解析(7,-5,10,10)，固有Polygon半宽12.5单列 |
| 缺少HalfPierceBudget.bind/首次前置门 | 原装M134可被误判先接触再退场 | 实际类方法，原装低枪口先拒绝；完整结算仍不冒充 |
| 用其他LCG/均匀浮点代替source randomOffset | 离散接触相位、RNG消耗错误 | 执行原Number公式与整数offset，各case/variant独立重置种子 |
| 普通弹使用25px/统一atan2 | 夸大宽相、零分量外观错误 | XFL解析约10px；实际Factory heading；非noJitter控制下每普通弹调用一次源散射RNG |
| 左射只反转pierce | 原装halfFlight目标检查顺序可能改变路径采样 | 两种左射都按已审源方向排列 |
| X右界相切改成不等号另一侧 | 源宽相边界被缩小 | 保留源`aabb.right < box.left` |
| 缺框用例仍有box/ambiguity无条件访问 | 原测试没有命中真正缺框，适配器可崩 | 增加真缺框与无效缓存区分，独立审计通过 |
| H4测试id拼错且静默continue | 两个反例测试实际只跑一个 | 精确id并assert存在，禁止零样本通过 |
| 首触汇总取整发firstContact | 重叠输入把另一目标首触算给主目标 | 按主目标id取首触，原始source输出未改变，重建统计 |

最终独立审计18项全部通过，并绑定适配器及normal_geometry哈希。
这只解除限定范围内的工具交付阻断，不颁发生产正确性证明。

`noJitter=true` 是定位几何的显式控制：返回0并不推进源RNG，输出`rngDraws=0`。
最终普通弹成功投影结果中，1608条属于该控制，2400条实际推进一次源RNG；性能shot对照也关闭抖动。
因此“每普通弹一次RNG”只适用于未启用noJitter的控制路径，不能笼统描述全矩阵。

## 弃用批次

- `run1`：初始化模板、半穿前置门、随机算法不忠实；全部质量数字弃用。
- `run2`：仍使用普通弹25px简化、部分队列/缺框边界未收口；全部质量数字弃用。
- 早期`bench-output*`：绑定旧adapter；仅留审计轨迹，不用于最终成本表。
- `final-bench`：虽绑定最终adapter，但与质量扫描并行；改用独立运行的`performance-isolated`作为最终Node耗时证据。
- 前次工单所列数字：只作为待反驳线索，未当本轮验收阈值。

最终`final-run`原始结果哈希为`fe62f0fb93d5c691e51d1560f0edd9b98eb51536fa3d06631a6c47eb5dd49edd`。
跨目录重放得到同一哈希。统计阶段修正主目标首触归因后由同一未改动原始输出重算；没有重调语料或随机种子。

## 可推翻当前推荐的原生证据

真实M134姿态使源输入无法出现；area时间戳不满足假定；源AS2与Node控制域在浮点/显示量化上分叉；真实预算令接触机会无效；夹点在通常姿态有集中退化；一次getRect的尾部成本超过预算；或玩家明确选择现役边缘辅助合同。
任何一项成立都应调整或撤销候选，不修补报告来维持结论。
