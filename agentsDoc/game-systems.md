# 游戏系统索引

**文档角色**：游戏系统 canonical 索引。**最后核对系统边界**：2026-07-22。本文只维护稳定设计与入口索引；变动中的 candidate、promotion、测试计数和真人结论归对应实施基线或冻结发布记录，历史证据不能代表当前 tree。

---

## 0. 核心代码库速查（org.flashNight 七大包）

| 包 | 职责 |
|----|------|
| **arki** | 游戏引擎核心（战斗/渲染/场景/物品/单位） |
| **aven** | 协调与测试（EventCoordinator、Proxy、测试框架） |
| **gesh** | 通用工具库（array/string/number/object/pratt/path/xml 等） |
| **hana** | 小游戏资源（库符号注入主文件运行时） |
| **naki** | 数据结构与数学（排序、随机数、缓存、插值） |
| **neur** | 事件/控制/计时/状态机（EventBus、计时器三级体系、Tween、导航） |
| **sara** | 物理引擎（粒子、约束、碰撞、复合体） |

核心类库路径：`scripts/类定义/org/flashNight/`

---

## 1. 子弹系统
- **位置**：`scripts/类定义/org/flashNight/arki/bullet/`
- **核心**：BulletFactory（工厂模式创建和管理子弹实例）
- **霰弹分配**：非敌方标准横向霰弹以纯数据旧衰减参照保持首接触的单体段数和命中资格；实际弹丸共享有限预算，并以每发数字身份去重、自然触地/射程收尾。适用范围、性能边界与验收入口见 [霰弹枪压制与横向联弹分配](../docs/霰弹枪压制与横向联弹分配-2026-10-14.md)。

## 2. Buff/属性系统
- **位置**：`scripts/类定义/org/flashNight/arki/component/`
- **核心**：BuffCalculator 等组件
- **持久属性更新**：领域提交、三 bit 冷投影、完整 lifecycle ticket、资源及失败恢复统一见 [玩家属性合同](../docs/player-stat-refresh-contract.md)；新增内容在领域成功收口接一次，不在 UI 自行拼装刷新序列。
- **审查文档**：`tools/BuffSystem_Review_Prompt_CN.md`、`tools/BuffSystem_NestedProperty_Review_Prompt_CN.md`（v2）

## 3. 事件系统
- **位置**：`scripts/类定义/org/flashNight/neur/`
- **核心**：自定义事件总线、EventDispatcher 模式
- **审查文档**：`tools/EventSystem_Review_Prompt_CN.md`

### 场景事件阶段
- `SceneChanged`：场景切换的根事件，用于清理旧场景状态、刷新坐标/表现/UI 快照等直接响应。
- `SceneRuntimeReset`：由 `scripts/通信/通信_fs_帧计时器.as` 在 `EnhancedCooldownWheel.I().deactivateAll()` 和运行时保护状态重置后发布。只用于需要在全局计时任务清理后重建循环、对象池或运行时句柄的子系统，不是 `SceneChanged` 的通用替代。
- 当前明确订阅者：弹壳系统在该阶段重建弹壳池与全局更新循环，避免 `EnhancedCooldownWheel` 全局清理后出现外部 running flag 假活。

## 4. 计时器系统

分层架构：

| 层级 | 组件 | 位置 | 说明 |
|------|------|------|------|
| 帧驱动 | `"frameUpdate"` 事件总线 | `ServerManager.as` 每帧 publish | 全局帧心跳源 |
| 轻量层 | `EnhancedCooldownWheel` | `neur/ScheduleTimer/` | 128 槽位时间轮，最大延迟 **127 帧（~4.2s@30FPS）** |
| 重型层 | `TaskManager` + `CerberusScheduler` | `neur/ScheduleTimer/` | 三级时间轮 + 最小堆，最大延迟 60 分钟，支持重入/暂停/生命周期清理 |
| 通信层 | `_root.帧计时器` | `scripts/通信/通信_fs_帧计时器.as` | TaskManager 全局 API 封装 + PerformanceScheduler |

- **禁用原生 `setTimeout`/`setInterval`**：游戏逻辑与帧动画深度耦合，必须使用帧驱动计时器
- **零间隔持久任务顺序契约**：同一 `TaskManager` 按任务本次进入 `zeroFrameTasks` 的顺序执行；持续留表的 `0→0` 更新不换位，分发外 `0→正→0` 按重新入队排尾。ID 快照在时间轮和 pending reschedule 之后的零间隔分发阶段入口收集：时间轮回调新建零任务本次 `updateFrame()` 执行，零任务回调新建 ID 下次执行。快照时已有 ID 在分发中重入不提供延后保证；生产者必须先于消费者入表
- **审查文档**：`tools/TimerSystem_Review_Prompt_CN.md`

### 选用决策

**默认选 EnhancedCooldownWheel**（轻量、GC 友好）。升级到 TaskManager 的场景：
- 延迟超过 127 帧（CooldownWheel 位运算会回环）
- 需要生命周期自动清理（`addLifecycleTask` + `EventCoordinator.addUnloadCallback`）
- 回调中需要修改其他任务（v1.8 重入契约）
- 需要暂停/恢复/动态延迟调整（`delayTask`）

## 5. 摄像机系统
- **位置**：`scripts/类定义/org/flashNight/arki/camera/`

## 6. 音频系统
- **位置**：`scripts/类定义/org/flashNight/arki/audio/`
- **核心**：LightweightSoundEngine（实现 IMusicEngine 接口）
- 音频资源目录：`music/`、`sounds/`

## 7. 物理引擎
- **位置**：`scripts/类定义/org/flashNight/sara/`
- **功能**：粒子系统、物理约束、表面碰撞检测

## 8. 深度管理（已投入使用）
- **位置**：`scripts/类定义/org/flashNight/gesh/depth/`
- **核心**：DepthManager.as — Twip Trick 模运算 Y 排序，swapDepths 劫持透明接入
- **测试**：DepthManagerTest.as（30 功能 + 性能基准）

## 9. 数据结构与算法
- **位置**：`scripts/类定义/org/flashNight/naki/`
- **内容**：DataStructures（AVL/红黑树/BVH/图/堆/并查集/LRU/BigInt 等）、RandomNumberEngine（LCG/MT/PCG）、Cache、Interpolation、DP、Sort

### 排序子系统（`naki/Sort/`）

**主力排序：TimSort.as**（v3.3，稳定）— `sort()` + `sortIndirect()` 两入口。文件头"AS2/AVM1 平台决策记录"是项目中最详尽的 AVM1 字节码实测总结。其他实现：PDQSort、PowerSort、NaturalMergeSort、InsertionSort、QuickSort。

| 场景 | 推荐 | 原因 |
|------|------|------|
| 极小数据（≤10-20） | 手动插入排序 | 避免 C++ 桥接固定开销 |
| 有序/近似有序、需稳定排序 | TimSort | O(n) 最优，极限优化 |
| 原生 `Array.sort()` | **谨慎** | 朴素快排，有序数据退化 O(n²) |

## 10. 通用工具（gesh，21 个子模块）
- **位置**：`scripts/类定义/org/flashNight/gesh/`

### 高频子模块

| 子目录 | 核心类 | 用途 |
|--------|--------|------|
| `array/` | `ArrayUtil`、`ArrayPool` | ES6 风格数组方法（**仅限测试**）；数组对象池 |
| `number/` | `NumberUtil` | `clamp`/`normalize`/`remap`/`defaultIfNaN`/`toFixed`、角度转换 |
| `object/` | `ObjectUtil` | 深拷贝（循环检测）、`deepEquals`、多格式序列化 |
| `pratt/` | `PrattEvaluator` | 表达式求值引擎，`createForBuff()` 供 Buff 动态公式 |
| `string/` | `StringUtils`、`KMPMatcher` | HTML 编解码、压缩（LZW/Huffman）、KMP 匹配 |
| `path/` | `PathManager` | 资源路径管理与环境检测 |
| `xml/` | — | XML 解析工具（详见 [data-schemas.md](data-schemas.md)） |

> 其余 14 个子模块（func/property/iterator/json/symbol/arguments/depth/text/tooltip/toml/fntl/regexp/paint/init）按需查阅源码目录。

## 11. 小游戏系统（未投入使用）
- **位置**：`scripts/类定义/org/flashNight/hana/`
- 作为资源文件存在，库符号注入主文件运行时（详见 architecture.md「子 SWF 加载与通信」）

## 12. 关卡系统
- **帧脚本**：`scripts/逻辑/关卡系统/`
- **数据**：`data/stages/`
- **跨图限时**：`StageManager` 持有单次 `GameStage` 会话的 `StageTimePoolController`；`SubStage/TimePoolRef` 可表达连续、A-B-A 续算和 A+B 重叠池。`WaveSpawner.tick()` 后才推进有效帧，保证同帧通关优先；暂停、对话、转场与未引用子图不扣时，结束/失败/退出/重开清空且不持久化。
- **展示边界**：AS2 独占剩余帧和 `FailStage` 裁决；Launcher XMLSocket `T+|id|seconds|label` / `T-|id` / `T!` 仅向 keyed NativeHud 状态行投影，不能复用按波次重置的 `WaveInformation.Duration`、Buff `TimeLimitComponent` 或 `W/wave_timer`。
- **碰撞层权威与重绘**：`SceneCollisionManager` 持有边界之外的 polygon 追加快照与 MC 矩形；`ObstacleRenderer` 在普通障碍初绘成功后把同一 MC / 矩形直接登记进该权威集合（AVM1 不保证 `for..in gameworld` 枚举时间轴子实例），`redraw()` 在 `clearAll()` 后只回放全部追加来源与存活登记 MC，不得因任一 MC 卸载丢失普通障碍。`SceneManager.removeGameWorld()` 必须先通过 loot authority barrier；成功后才停帧更新，再在 dispatcher/gameworld 存活时 `dispose()` 精确旧层和 MC/矩形强引用，最后才销毁 dispatcher 与 gameworld；本轮静态门 **35/35**，2026-07-25 最终 helper/marker 代码冻结后的 fresh CS6 回归为 **21/21、4/4 cases、0 failed、Compiler Errors 0/0、32K retry=0**；专项门见 [testing-guide.md](testing-guide.md) §2。
- **关卡事件音效**：`StageEvent` 消费 XML 解析后已归一化的 `Sound[]`，只逐项播放有效非空音效名；不得再保留永远不可达的字符串分支。本轮静态回归 **11/11**。

### 过场暂停与结束清理

**独立影片与透明过场（#43，关联 #526）**。军阀前线基地第三图拾取“资料”时，`StageEvent` 只识别该 Pickup 的 `Animation.Film=frontline-record`。拾取仍按原流程完成。`CutsceneService` 以 `stage_film` 暂停本场。Host 校验连接、场景和播放编号，经 `stage-film` 面板播放固定的 `flashswf/movies/前线基地过场动画_AS3.swf`。它是 Animate 2024 直接导出的 674 帧 AVM2 时间轴。旧同名视频封装 SWF 和 MP4 不参与播放。

影片接受当前互动键、Enter、Esc 和点击跳过，忽略重复按键。AS2 在获准播放后申请音乐暂停，结束或取消时按原请求释放，保留手动暂停或后续新曲。首帧通知只表示渲染开始。自然结束要同时满足 674 帧和文档根已停。失败、跳过、换场、连接或心跳丢失同样清理播放实例。Host 关闭匹配面板后发 `stageFilmClosed`，AS2 按场景和编号收回本片租约。旧宿主拒绝时安全略过。

**透明层**。仅登记的 16 个精确路径使用 stage-motion。现役关卡 XML 对应其中 15 个，另一个 movie_gk_24_1 可隔离预览。动画和改键提示绘入现有 NativeHud 的最上层，覆盖普通 UI、HUD 和对白。透明区域露出下层。暂停时只拦住画面覆盖区和提示区域，AVP 另保留底部跳过按钮。对白活动时优先处理对白。非暂停故障转场不拦世界操作。FakeStageClear 保持原 Flash 路径。

AS2 控制暂停、跳过、教学提示、换场及按片长兜底。AVM1 运行在现有 WebView2 的隔离子页里，不能直接写游戏根。Host 通过共享缓冲接收预乘透明帧，按原时间轴的舞台坐标显示。复用消息通道，播放时不打开面板或新增焦点对象。首帧前拒绝或初始化失败可交回旧壳，已呈现后不重播。

实现、测试、媒体约束见 [过场运行说明](../tools/stage-motion/README.md)。日志按 `stage_motion_presented`、`stage_motion_closed` 以及 `stage_film_presented`、`stage_film_closed` 核实。与 U12 的换场遮罩各自独立。

`_root.最上层加载外部动画(path, pause)` 把暂停需求交给 `arki/scene/CutsceneService.as`。进场、通关和 StageEvent 都传入 XML 的 Pause 语义；不得在装载后另裸写暂停。旧壳路径在首帧执行前取得 `PauseManager.leaseLegacyAnimation`，并兼容服务中登记的旧素材首帧暂停。只要动画、对白、其他界面或奖励提交中任一暂停责任尚未结束，游戏保持暂停；最后恢复此前的业务基值。手动暂停使用 `PauseManager.set(value, "manual")`，普通 lease 在受管动画以外保留原裸写契约。

受管素材和空外壳都使用不复用的实际实例名；原中文壳成员作为别名继续提供给旧调用方。卸载后保留 native 名称的 MC 不能继续持有会话标记，也不能同名重建后继续装载。动画根实例与空外壳交换深度，保留素材原有父级和显示层级；结束时还原外壳并移除旧片。完成、自行卸载、替换、加载失败和 SceneChanged 均进入幂等清理。根上的逐帧观察者兼容丢失 onUnload 与同路径父层重建；会话身份使用普通对象，异步回调显式携带该身份。清理期间继续保护旧 onUnload 裸写，下一根帧释放动画责任。用不复用的外壳实际实例名确认层级归属，重建后不允许旧片调整新壳深度；原壳迟到删除导致中文别名丢失时，从仍存活的独占外壳恢复别名。修理大学章节继续使用自身 book_chapter 暂停责任；未登记且未请求暂停的素材沿用原挂载路径。现有动画 SWF 无需逐一重编，逻辑只发布 asLoader。

**对白快进与过场输入（#478）**。按 Enter 或互动键先补全当前句，再推进。按住 Enter 260 ms 后，每隔至少 75 ms 尝试推进一次。只有上一组匹配的 hide 到达时控件仍持有快进，才允许同场景紧邻的下一组在 800 ms 内免首拍续接。关卡对白的 v1 show、v2 book 附带可选的 `stageGameFrame`，使用暂停时不递增的游戏帧。帧号变动说明战斗已恢复，禁止续接。旧报文无此字段时沿用时间窗。抬键、点击、失焦、占位、插话聚焦、出现选择及手动关闭均中断快进。显示选项时推进键不越过当前句。

仅对 `_skipTails` 已审查的 16 种素材开放普通跳过。更新或新增时先核对根时间轴、嵌套脚本及必要中途事件。出现跳过提示时互动键、Enter 和 Esc 接受本帧按下边沿，同批抬起仍算短按，持续按住 Enter 的兜底按 15 个有效输入帧计。对白优先，`NativeDialogueService.hasActiveSession()` 在待提交期间也保留交互归属。切换对白与影片时松开再按，已消费的 Enter 不借系统连发穿透。全屏退出只在可跳过的 stage-motion 提示生效时让位于影片，面板与交互的 Esc 优先级保留。章节只接受新按下的互动键或 Enter 逐页继续。旧壳验证实际总帧数后跳原尾帧，stage-motion 由 AS2 `endMotion` 收尾并按需补教学提示。

跳过提示由生命周期观察者持有独立子层，结束、替换或对白接管时只移除自身提示。互动键 down/repeat 在下发场景互动前查询 `CutsceneService.blocksWorldInteraction()`，受管动画及跳过键尚未松开时不广播，避免同次 E 顺带触发门或拾取。根观察者在尾帧结束后继续追踪该键到松开，兼容这期间改键。`IsolatedInputPolicy` 禁止旧输入驱动时不开启动画跳过采样和提示。

专项回归入口为 `scripts/run-cutscene-tests.ps1`，涵盖暂停交叠、现有素材真实加载和结束脚本、交互键采样边界及跳过后的场景输入消费；暂停/对白归属改动还需运行 `scripts/run-native-dialogue-tests.ps1`。完整关卡中的画面、声音、对白节奏与物理 E 键操作另由人工验收。

## 13. 装备生命周期系统
- **帧脚本**：`scripts/逻辑/装备函数/`（每个 `.as` 注册 `_root.装备生命周期函数.XXX初始化/周期`，物品 XML `<lifecycle>` 节点按装备绑定，战斗中驱动动画/特效/子弹/buff）
- **用途索引 + API 快查 + 新增 7 步流程**：`scripts/逻辑/装备函数/README.md`（就近 hub）
- **编译真源**：`scripts/asLoaderManifest/frame37.as`（f37_N chunk，**非**旧 `装备函数列表.as`，后者已退役删除）；三方一致性门 `tools/validate-equip-fn-coverage.js`
- **装载/销毁边界**：`attr_N` 的 init/cycle 可独立存在；init-only 不创建帧任务。主动整只重建/移除装备单位时先 `DressupInitializer.teardownLifeCycles(unit)`，再 `removeMovieClip()`，不能只依赖迟到的周期自清理
- **canonical / runtime 投影边界**：`DressupInitializer` 在 11 槽装载后由 `RuntimeEquipmentProjection` 冻结 exact refs 与 `level/tier/mods` 语义签名，全部 lifecycle 完成后提交 applied stamp，teardown 统一回收 alias。吉他喷火、死者之手这类复合武器只能用 owner/version 绑定的 `reserveEmptySlotAlias → commitSlotAlias` 借用 canonical 空槽；CharacterBuild 以 manager 规范化后的 canonical 状态判定 dirty，HP/MP、Buff 内容、姿态、弹药、战技和形态都不参与 dirty
- **视觉引用换分支**：单位整体替换 `man` 时，当前活动 `unit.man` 下的新 holder 应接管同基础引用/实例的规范注册；旧 `man` 即使仍有 parent 也不得继续占用可见武器的生命周期引用。同一活动 `man` 内真实并存 holder 仍使用 `#N` 隔离
- **非人形换装桥**：调用 `DressupInitializer` 的普通敌人模板若没有人形模板的 `装载主动战技/装载副武器控制槽/装载生命周期函数/完成生命周期函数装载`，会在基础装备与射击初始化之后提前中断，使白板枪能开火但 lifecycle 动画、特效与变速全不运行。应在明确采用换装核心的单位服务边界按缺失项挂接成熟函数，不要扩大修改全局敌人模板，也不要覆盖素材已有实现
- ⚠ 与 `org.flashNight.arki.item.equipment`（class 化装备**数值计算**系统）是两套平行系统，勿混

## 14. 套装效果系统（一期实现与实机复核中）
- **设计与验收真源**：[套装系统设计与剑圣一期验收](../docs/套装系统-设计与剑圣一期验收-2026-07-14.md)
- **运行边界**：每单位一个逻辑 `SetEffectController`；一期保留子装备自治 tick 和成员 `<lifecycle>` 完整配置，用 `setGate/effectId/componentId` 在通用 loader 解析前门控。中心 routine 保存必需组件 manifest、共享 context 和 placement 通道；placement 在引用重建后即时校正，预计算任务每帧各采样一次有效肢体的 target-local 基向量，胸甲/腿甲共享 `身体_引用`，手甲消费 `左下臂_引用`，组件 tick 逐帧消费缓存而不重复执行肢体坐标换算。五个 ref 由既有 loader 创建后登记到 effect record，preflight/commit/rollback 保证任一组件失败时整套不提交。头甲的低光夜视与常驻扫描/锁定相互独立。原体抗性表项是开启对应定向破击的负向暴露，不是普通 Buff；一期按 `baseIfMissing=10 + value=75` 聚合为 85，写入层不钳制
- **接线点**：`updateLifeCycles()` 清理后先 `prepare`，再装载单件生命周期，最后由 `_root.主角函数.完成生命周期函数装载()` 执行 `finalize`；一期以仅在五件齐全时激活的剑圣装甲重构作为纵向验收

## 15. 地图资源箱中央裁决与 Web-only 瞬态战利品容器

- **唯一产品路径**：六类地图箱由 `BoxInteractionArbiter` 做领域准入；所有合法正整数 `row/col` 只进入 `LootContainerService` 与 Web loot panel。生产 XML/runtime 不使用 rollout marker，Flash renderer、claim-only adapter、observer recovery 与 S0 平行编排均不属于当前路径。
- **中央裁决**：每个 world 只有一个箱体互动监听，一次输入按 `(dx²+dz², registrationOrder)` 选择至多一个箱。六 preset 白名单只防止投影召唤器等非箱元件被 `row/col` 劫持，不是地图或尺寸白名单；已识别箱注册失败必须整体 initialize 回滚，不能降级到逐 target legacy listener。
- **网格选择**：`LootContainerService.classifyMapChestShape()` 接受 `1×1`，并以 `col<=8 && row*col<=64` 作为 Web 能力上限。畸形或超界正网格 fail-closed：不 kill、不滚奖、不显示 Flash UI。只有精确 `0×0` 的 direct 箱继续地面掉落；负数、单边为零、混合或缺字段全部 fail-closed。攻击破碎保持地面掉落语义，不打开 Web。
- **破碎时间轴**：六类 canonical linkage 都必须有统一开启回调；所有可攻击且有“破碎”标签的箱必须在该标签帧调用统一破碎脚本。已存在 reservation/active/suspended authority 时，break guard 阻止重复发奖；没有 authority 的破碎与精确 `0×0` 直投也必须先通过 Web 物化器共用的完整掉落规则校验，坏配置只 trace 并停止。
- **AS2 权威**：`LOOT_COMMIT_PENDING` 先完整预检并一次物化到真实 `ArrayInventory`，再提交 own-kill/opening frame；`chestSessionId ↔ lootContainerId ↔ inventory` 一对一。只允许 loot→玩家，特殊资产先完整预检再事务提交。
- **幂等与未知结果**：claim/close 使用 operation id、authority revision、slot/close lease 与 exact binding。未知写不得重放，只能 query；成功和容量零写都需精确状态证明，错误名本身不是证明。
- **状态收束**：空箱为 `CONSUMED`；非空 X/Esc/backdrop 为 `LOOT_SUSPENDED`；只有二次确认的“放弃剩余”进入 `ABANDONED`；anchor/场景失效进入 `EXPIRED`。同场景同 anchor 可重开同一 inventory，v1 不跨游戏进程持久化瞬态 loot。
- **运输恢复**：Host 只管理 tracked panel、pause、bind/close 和重连；Web 只展示并发意图。初次、reopen、mount、navigation 或 socket 故障都必须保留同一 AS2 authority，不创建替代 renderer 或第二份奖励。scene teardown 在 authority 收束前 fail-closed。
- **同页整理**：普通满包可在同一 `loot` panel 内切换背包—战备箱 organizer，保持同一 `panelInstanceId`、binding 与 pause；返回前必须取得 fresh `LOOT_ACTIVE` snapshot。collection cap 不映射 organizer。
- **旧资产边界**：地图箱完成标准是旧 renderer/API 的地图生产引用不可达；仓库已迁到 Web-only，主 XFL 的 Include、递归放置及发布 SWF 的 ImportAssets/linkage/PlaceObject 闭包都不得再到达 `资源箱界面`。standalone legacy XFL 可作为封存资产暂留磁盘，物理删除不是本轮准入条件，但不得恢复 main 可达性。
- **S0 决策**：`ChestSessionService / ChestS0SocketBridge / DevLockboxS0` 及 Web bootstrap/adapter/wire 已退役。普通 Lockbox 小游戏可独立保留，但未来地图开锁必须另立协议和 ADR，不得恢复 dormant gate 或插入 loot 前置分流。
- **验证口径**：静态门全量扫描 stage、掉落规则和 XFL callback；AS2/Host/Web 自动门覆盖网格边界、arbiter、journal、stale/duplicate/unknown、disconnect、organizer 与 teardown。真人只做正常标题帧/NativeHud、代表性装备箱领空、生存箱满包整理、保险箱单击 suspend/reopen，以及装备/生存破碎；direct 有现成夹具时顺带目视，数值、存盘与重启回读尽量自动化并合并标准入口验证。
- **证据分层**：严格使用 `compiled → candidate_built → candidate_executed → e2e_verified → promoted → standard_entry_verified`。旧单-canary 的 candidate、promotion 和标准入口只作历史证据，不能覆盖当前全正网格 tree。
