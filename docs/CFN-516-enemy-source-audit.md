# #516 非人形待雇消费者范围核对

冻结源 `7dec25f1acabc77ae7a2dad04075d83f9700a5bf`。读取方式为该 ref 的只读 `git ls-tree`/`git show`；没有检出或修改资源、index/ref，没有编译或读取运行中 SWF。

## 裁决

现役 `_root.可雇佣敌人列表` 共 17 项，均通过 `创建可雇用敌人实体对象` 设置 NPC=true、佣兵数据；默认初始化由 UnitAIInitializer 选择 Mecenary。17 个真实 linkage 主元件及其 inline 实例脚本均调用 `_root.初始化敌人模板`、逐帧 `_parent.行走()`；均未覆盖行走/移动/状态改变，也未初始化操控编号。准入默认 enemy 三方法组合并接受 undefined/-1 控制编号，能够覆盖这 17 项的源码默认地面路径。

这不是已发布 SWF 的运行资格证明：原生验收仍须打印各 live 单位三方法 identity、操控编号、状态/脚点/思考标签及 follower.start 结果。静态核对范围是各主元件全部 script 节点；没有据此声称所有递归子资源或外部运行时替换均不存在。

## 配置与源链

刷新配置：`scripts/逻辑/关卡系统/关卡系统_lsy_非人形佣兵刷新系统.as:208–228`。XFL 源路径由 `data/items/asset_source_map.xml` linkage 映射与冻结 Git tree 双重核对。下表行号为 XFL 文本原行号。

| 刷新兵种 | XFL 源文件 | 初始化 / 行走调用行 | 默认方法覆盖 |
| --- | --- | --- | --- |
| 敌人-盗贼大叔 | `flashswf/arts/things3/LIBRARY/敌人-盗贼大叔.xml` | 105 / 258 | 无 |
| 敌人-盗贼侏儒 | `flashswf/arts/things3/LIBRARY/敌人-盗贼侏儒.xml` | 103 / 270 | 无 |
| 敌人-盗贼瘦子 | `flashswf/arts/things3/LIBRARY/敌人-盗贼瘦子.xml` | 111 / 267 | 无 |
| 敌人-盗贼枪手 | `flashswf/arts/things3/LIBRARY/敌人-盗贼枪手.xml` | 107 / 260 | 无 |
| 敌人-狂野玫瑰马尾姑娘 | `flashswf/arts/things3/LIBRARY/敌人-狂野玫瑰马尾姑娘.xml` | 97 / 243 | 无 |
| 敌人-辫子姑娘 | `flashswf/arts/things3/LIBRARY/敌人-辫子姑娘.xml` | 99 / 245 | 无 |
| 敌人-黑铁会死士 | `flashswf/arts/things3/LIBRARY/敌人-黑铁会死士.xml` | 103 / 246 | 无 |
| 敌人-黑铁会刺客 | `flashswf/arts/things5/LIBRARY/敌人-黑铁会刺客.xml` | 104 / 355 | 无 |
| 敌人-黑铁会大叔 | `flashswf/arts/things5/LIBRARY/敌人-黑铁会大叔.xml` | 104 / 250 | 无 |
| 敌人-劫掠少女 | `flashswf/arts/new/3XD做的npc/LIBRARY/劫掠少女/敌人-劫掠少女.xml` | 92 / 256 | 无 |
| 敌人-黑铁死士精英 | `flashswf/arts/new/公共素材位0/LIBRARY/黑铁精英敌人/游侠/敌人-黑铁死士精英.xml` | 102 / 242 | 无 |
| 敌人-精英战术少女 | `flashswf/arts/new/公共素材位0/LIBRARY/精英战术少女/敌人-精英战术少女.xml` | 108 / 242 | 无 |
| 敌人-双喷少女 | `flashswf/arts/new/公共素材位0/LIBRARY/双喷少女/学姐.xml` | 75 / 209 | 无 |
| 敌人-刀狙少女 | `flashswf/arts/new/3XD做的npc/LIBRARY/刀狙少女/敌人-刀狙少女.xml` | 145 / 427 | 无 |
| 敌人-黑铁精英流锤兵 | `flashswf/arts/new/公共素材位0/LIBRARY/黑铁精英敌人/流星锤/敌人-黑铁精英流锤兵.xml` | 97 / 290 | 无 |
| 敌人-黑铁重锤 | `flashswf/arts/new/公共素材位0/LIBRARY/黑铁精英敌人/重锤/敌人-黑铁重锤.xml` | 103 / 256 | 无 |
| 敌人-黑铁武士 | `flashswf/arts/new/公共素材位0/LIBRARY/黑铁精英敌人/黑铁武士/黑铁武士.xml` | 93 / 283 | 无 |

双喷少女实际 symbolName 为 `双喷少女/学姐`，黑铁武士为 `黑铁精英敌人/黑铁武士/黑铁武士`；不能只按 linkage 名拼文件路径。完整可复核清单见同目录 `CFN-516-enemy-source-audit.json`：配置索引/行号、名字、runtime SWF 映射、冻结 XFL 路径、Git blob、SHA-256、标准初始化/逐帧行走判据、方法覆盖、状态标签和原生 NOT_RUN。该清单固定在上述 baseline，不追随当前工作树隐式变更。

四类库的思考标签元件都调用 `_root.初始化思考标签(this)`；现役 `scripts/逻辑/单位函数/单位函数_lsy_敌人ai.as:221–225` 将其 `_name` 改为“思考标签”并隐藏。XFL 实例没有静态 name 属性不代表运行时缺失该门。清单单列这 4 个元件的 blob/SHA 与调用行。

## 保留的特殊状态边界

- 刀狙少女会切到 `空手跳`、`近战`、`空手攻击`；重锤/武士有独立近战冲刺/招式选择。这些状态不等于默认地面行走。Follower 只在当前攻击模式的站立/行走/跑状态准入，浮空/倒地/硬直、击退 driver、特殊 owner 均拒绝。
- 自定义行走、移动或状态改变的 enemy 不继承本适配；start 返回 movement-unsupported。不能仅因某自定义方法内部最终调用 Mover 就放宽。
- 人形模板仍只接受操控编号 -1；undefined 例外仅在 enemy 三默认方法同时匹配时成立。手控或控制目标、非 Mecenary / 非 NPC、AI/owner/world/service/revision 改变继续让权。
- Enemy 暂停分支原来就清四向键并停止动画。该分支在钩子之前保留，暂停没有反馈样本；恢复后输入快照不符会 interrupted 并请求重新规划，不计 blocked。

## 修改与验证

- 敌人模板只在行走函数暂停恢复之后插入 25 行；移除该插入块后与冻结原函数字节一致。未绑定路径只新增一次字段读取和一次 null 分支，不新增方法调用、速度 getter 或对象分配。
- 正式模型入口 `tools/test-ground-navigation.js`：1159 人形 + 1152 enemy 无钩子严格差分，37 导航场景，2434 断言 PASS。enemy 覆盖走/跑、默认 undefined 编号、暂停清键恢复、分轴真实受阻、revision 变化、自定义三方法拒绝、同值手控/owner 让权、到达后位移/模板替换。
- 证据等级 NODE_SOURCE_BODY_MODEL_ONLY；CS6/AVM1/17 真实实例与医务室业务体验 NOT_RUN。

最终点策略补充：仅当前路径索引已经是最后一点时，正有限数 arrivalX/arrivalZ 才启用严格矩形判据 abs(dx)<arrivalX 且 abs(dz)<arrivalZ；所有前置拐点仍按半轴步长容差逐一通过。新增模型验证 50×25 范围及严格边界、已靠近最终区域但必须完成中间拐角；首次 terminal 脚点快照保持不变。
