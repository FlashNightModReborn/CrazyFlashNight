# 世界深度与显示生命周期

SceneManager 持有世界直接子级的地址空间。每个地址带仅在当前 gameworld 内有意义。背景加载壳、联弹容器、单位子容器与 UI 各自保有局部深度。

| 用途 | 深度（含端点） |
| --- | ---: |
| 既有背景和尸体位图 | 时间轴底部 |
| 地图碰撞占位 | -2 |
| Background | 0–1023 |
| Ground | 1024–4094 |
| 普通子弹父平面 | 4095 |
| WorldY | 4096–874751 |
| 稳定溢出 | 874752–889999 |
| Foreground | 890000–899999 |
| 创建与显式驻留 | 900000–999999 |
| 效果与烘焙父层 | 1048000、1048100 |
| 显式表现 Overlay 预约 | 1048200–1048299 |

WorldY 的同时排序容量为 512 个 ID。一个地址为 bandLow + q × N + id，其中 q = floor((clamp(sortY) − yMin) × S)。硬带与唯一 ID 共同保证 (depth − bandLow) % N = id。同一桶内按活跃 ID 排列。重标定用最后一个有效的 clamp 前锚点同步重放存活对象。失败时保持原标定。

## 创建与资产

动态创建先预约同一世界内的空地址，确认实际占位后交给最终深度策略。getNextHighestDepth() 的数值兼容入口用于同一同步栈，跨帧创建要保留 owner 回执。资产可在开始帧调用 _root.地图元件.登记深度(mc, policy, offset, priority)，并在早到场景保留 __worldDepthDeclaration。实例的显式锚点或偏移优先于元件默认值，CF6 通行的 presentation owner 优先于普通脚点。Depth 只接受 Background、Ground、Foreground 带内的固定整数。横向刷怪 Offset 是 X 偏移。

管道、钻头和其他静态 WorldY 对象在首次绑定、真实锚点变化或重标定时写入。井盖、地图箭头和封印地面效果使用 Ground。墙门和 CF6 A07 道路使用 Background。移动单位的兼容 hook 接收已审计的 Y 参数。时间轴局部数字、对象交换和作者控制的动画仍由原父容器处理。

## 退场与压力

地址预约、受管 ID、溢出和晋升复用同一个普通 Object owner。改名同步 rekey。延迟回调从调度时捕获 owner 与世界身份。业务退场可保留 MC 及其深度身份，原生删除确认地址腾空后才回收。活世界 clear 先预约并迁出所有仍显示的 WorldY 对象，再释放 ID。整世界卸载先封闭世界并解绑 hook，物理卸载后丢弃整域账本。

updateDepth 返回 true 表示 managed 或稳定 degraded。固定带、WorldY 和溢出地址互斥。容量用满时经过有界压力清理，仍满则稳定降级。服务帧维护每帧至多检查 8 个待晋升对象。遇到待恢复的满载世界时，每 16 个服务帧检查遗留占位。同一帧的显式压力与维护共用扫描门。

## 构建与回归

原生 scripts/run-issue364-depth-tests.ps1 验证真实 MovieClip 地址、生命周期、容量、加载和像素遮挡。逻辑变更通过 scripts/compile_test.ps1 -Target publish 发布匹配的三模块。XFL/FLA 资源按各自权威源逐一发布并用 FFDec 回读。资源资产通过 _root 调用深度声明。

## 萨姆表现层接缝（#541）

`Overlay` 仅允许显式 `newOwner → reserve → claim` 预约，不进入地图 `Depth` / `Foreground` 声明的固定地址白名单。`Sam4DisplayLayer` 在当前世界持有局部层与 owner；三种显式慢弹只在原子弹父层为世界直接子级、无位置/旋转/缩放变换时借用此层。其他父链或变换回落原父层，保留原碰撞与运动坐标，并在专用计数中记录表现回退。死亡激光独立预约同带，继续由正式渲染消费者管理池与清理。

该带在 Flash 内位于前景与尸体烘焙之后；不改变 `StaticForegroundCache` 的 Foreground owner、Host wire 或原生合成顺序。启用前需原生层级、前景门/物件、源库 linkage、碰撞/销毁/暂停与同名世界替换验收；源码地址关系不能代签跨层像素遮挡。
