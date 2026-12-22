# 场景导航候选合同（#516）

本类只规划地面 X/Z 路径，不选择目标、不写方向、不判定实际到达。`path[].y` 表示 Z。
云端差分与本地原生复测见 [CFN-516](../../../../../../docs/CFN-516-navigation.md)。当前每有效游戏帧 48 份工作配额。请求自己的临时禁格会在结束或取消时恢复。

## 生产接线

- `forWorld(world, layer, CollisionLayerRenderer.revision, xmin, ymin, xmax, ymax)` 懒取得当前服务。world/碰撞层未就绪时返回 null；缺失碰撞层同时撤销旧场景服务绑定，调用者保持停步等待。
- 实例是普通对象身份；`world.__navigationService` 必须仍等于该实例。碰撞层另持普通对象 `__navigationCollisionIdentity`，拒绝 MovieClip 同路径重绑。
- `request(owner, generation, sx, sz, gx, gz, speedX, speedZ)` 绑定普通 AI data、意图代际、起终点、移动能力和当前拓扑版本。调用方持有 `owner.__navigationGeneration`；服务只拥有 `owner.__navigationRequest`。
- `hasPending()` 供现役有效游戏帧入口惰性调用 `pump(gameFrame, paused, liveRevision)`。不能用暂停仍递增的 raw/server frame 代替 gameFrame。
- 消费路径前以当前代际和 **当前** `CollisionLayerRenderer.revision` 调用 `isCurrent`，并另验单位实例、实际位置、AI 类型与移动控制权。等待期间不沿旧起点移动；起点被外力改变就取消重请。
- 目标/意图/速度变化时先递增 generation，再 `cancel`；单位销毁/转 AI 同样取消。旧结果即使已 `ready` 也不得晚到接管。

`request` 同一 owner、代际、起终点、速度和版本完全相同时返回同一请求，不改变 FIFO 位置。
没有新计时器、EventBus 订阅、跨场景静态网格、每帧全局单位遍历。没有请求不建图；完成缓存随场景释放。

## 状态

| status | 可解释的含义 |
| --- | --- |
| `waiting` | 排队、建图、采样、搜索、回溯或验证尚未完成；不能当作无路 |
| `ready` | 本版本近似几何下的路线已生成并完成首末接线采样；不是实际到达 |
| `no_path` | 当前有限分辨率格图/近邻锚点中未找到路线；**不是连续空间不可达的证明** |
| `invalid` | 身份、代际、拓扑、坐标失效，或实际端点在障碍内；详见 `reason` |
| `cancelled` | 消费者明确取消 |
| `limit` | 队列、网格尺寸、长线段采样或有界改道达到限制；可冷却后择机再试，不能伪报成功 |

首选按实际 X/Z 速度比构造“先对角、再单轴”两段路线，随后尝试 HV/VH；只有三种短路均失败才建图。
网格使用四邻域和 Manhattan，转角压缩不删必要转角。实际点清空但所在格心受阻时，最多检查起终各九格邻近锚点。
格图成功后仍分片检查整条路线，包括真实起点到首锚点、末锚点到真实终点。末点保留精确 `gx/gz`。
门的落脚点与注册点一致时，若按速度构造的斜线与单轴分界在退场区内，保留两段采样，省去这个分界点的精确对位。HV/VH 避障转角照常保留。格路径只尝试把最后一个直角对齐到门轴，横移或纵移最多半格。首次验线受阻时，按原格路径恢复并重新采样，不消耗禁格改道次数。转换与采样均从本帧剩余额度扣除。
原格路径验证失败后最多改道两次，超出时返回 `limit`。超时卸载不计为进门。

碰撞点采样是有界近似：步长、网格分辨率与上限以 `SceneNavigation.as` 常量为准。
采样不越过终点，也不对短线段直接放行；比步长更薄的形状仍可能漏采，真实 Mover/碰撞拒绝后由执行层停步、反馈和重规划。
近邻锚点和有界重试也可能产生假阴性，尤其窄于格距的通道；不得把这种限制扩大成“地图本身无路”。

## 预算与维护工作

所有消费者共享同一场景、同一有效游戏帧的剩余额度；同帧重复 pump、dirty 或碰撞层替换不补发预算。
边界/碰撞实例更换保留同一 world 的预算账本；真实新 world 获得新账本。
FIFO 总槽位包括活跃搜索，拒绝超额请求；单个 AStarGrid 同时只执行一份搜索。无优先级插队，有限任务不会被后到任务饿死。

预算覆盖短路径采样、逐格初始化、格心采样、旧开放表清理、锚点检查、堆弹出、父链回溯、正序点对象生成、路径转换与连接验证。
每个 work 单位是有界阶段操作，**不是一个 CPU 指令或一毫秒**。堆操作还受网格总格数的对数上界限制；路径转换一个单位最多输出几个固定数量的点。
请求准入、失效和 identity 校验是每次调用 O(1) 的固定开销；队列上限不等于授权扩大生产单位容量。

观测字段（不输出常态日志）：

- `lastWorkUsed`：本服务本帧消费的 work；同 world 更换服务时总剩余额度仍共享。
- `lastHitTests`：实际采样调用；`takeProbeBudget` 的调用方应只申请即将实际使用的数量。
- `lastExpanded`：真正展开节点数；work 另计找到终点的弹出。
- `lastGridCells`：初始化 + 采样格次数；`lastGridSamples` 可分离采样和初始化。
- `lastPathNodes`：父链/正序转换/压缩访问工作；`lastPointAllocations` 和 `lastPathArrays` 分别计路径点对象、搜索结果/世界路线数组。
- `peakQueue`、`maxWaitFrames`、`completed`、`invalidated`、`gridBuilds`：本服务实例累计值。首个 pump 前的队列起点按首个有效帧计算。

这些计数不测 AVM1 GC、数组容量分配的 native 成本或真实帧 P95/P99。原生预算签收必须同时看完成延迟，不能仅压低每帧峰值。

## AStarGrid 的兼容接口

原 `find/findInit/findStep/getResult` 的默认结果及调用语义保留；原同步接口仍有初始化/清理/回溯的全量工作。
新增接口只供有界调度者显式使用：

1. `beginResize` 后每帧调用一次 `resizeStep`，返回 1 才完成逐格初始化。
2. 上一搜索取消/结束后，`prepareSearchStep` 清理旧开放位置；返回 1 才调用 `findInitBudgeted`。
3. `findInitBudgeted` 返回 -2 表示维护未准备，不是无路；返回 0 后用 `findStep` 推进。
4. 预算模式 `findStep` 返回 1 只表示找到终点；还须 `buildResultStep` 返回 1 才消费 `getResult()`。
5. `getLastMaintenance()` 给本次实际维护/堆弹出工作，`getLastBuiltPoints()` 给本次正序点对象生成数。

## 验证入口

云端稳定回归：`node tools/test-navigation-budget.js`。
历史原 API 差分另传 `--baseline <commit>`；工具也接受 `--repo <path>` 和 `--output <json>`。
它执行当前生产方法体，以独立 Dijkstra 验最短代价，同时有故障注入，不能代替 AVM1。

原生隔离 suite：`org.flashNight.neur.Navigation.SceneNavigationTest.runAllTests()`。
真实卸载/同名重建另调用 `runRebindingProbe(completionLine)` 并等待 `NAV516_REBIND_RESULT`；同步 suite 的回执不能代签这个延迟探针。
`completionLine` 可选，传入本轮 runner 的 Complete 行后，探针完成四帧重绑检查和清理才输出该行；启动探针后不得立即另发 Complete。
复用现役 TestLoader 编译/锁/恢复流程，核本轮 Compiler 0/0、刷新产物及两类行为回执。
