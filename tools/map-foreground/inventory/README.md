# #545 全仓前景清点

这个入口重跑 #470 的完整背景/场景源遍历，并把配置消费者、房间入口、资源文件、内容组和 authored 对象分开计数。只读源码及资源结构，不写生产配置，不编译 SWF，不进行运行时接管。

## 复跑

需要 Python 3.10+、Git，以及目标提交的 blob 对象；不需要 Adobe、lxml、Node、Host 或网络。工具从 **Git 对象库中的固定提交** 读取输入，工作区未提交文件不会混入结果。完整 `git ls-tree` 是分母，sparse checkout 不改变分母。Git 必须支持 `--no-lazy-fetch`；工具不会为缺失对象触发网络下载。

```bash
python3 tools/map-foreground/inventory/audit.py --root . \
  --ref f636aa1d0af6e479d1ec9a8786e75f72ff9eb2e3 \
  --out tmp/issue545-inventory/inventory.json --strict

python3 tools/map-foreground/inventory/audit.py --root . \
  --ref f636aa1d0af6e479d1ec9a8786e75f72ff9eb2e3 \
  --check tmp/issue545-inventory/inventory.json --strict
```

省略 `--ref` 时输入是启动时解析的 `HEAD`。要审计新提交，请显式换成该提交的完整 SHA，输出到新文件。`--check` 重新读取全部输入、重新生成，逐字节比较已有报告；不会只验证已有 JSON 的散列。

退出码：`0` 表示成功生成/一致；`1` 表示 `--strict` 下存在配置/身份契约错误或缺失 Git blob；`2` 表示两次结果不一致。历史配置 URL 不在目标树中会进入 `unreadable/status=not-in-tree`，不会擅自纠正路径，也不会与本地 `unavailable-git-object` 混为一谈。`--strict` 不是素材准入或实机验收门禁。

完整 JSON 约几十 MB，放入证据包或临时目录即可，不提交到 `data/environment/foreground/`。不生成/修改 `source.json`、atlas、catalog、migration、map-input 或任何 P0 产物。

## 两种验证分母

```bash
python3 -m unittest discover -s tools/map-foreground/inventory -p 'test_*.py' -v
```

CI 的这个命令使用内存 fixture，不要求游戏二进制、Git 历史或完整 checkout。覆盖缺文件、重复身份、内容漂移、ZIP CRC/边界、未知来源、可达/不可达 bitmap、无迁移权、同源 Foreground/WorldY、环境覆盖和重复生成等负例。

云端完整扫描使用目标提交的全仓 Git 索引及真实资产。**CI fixture 通过不等于全仓扫描通过**；全仓扫描通过也不等于 Windows/CS6/WGC/像素顺序或性能通过。每次完整扫描的真实分母见输出 `scope`、`fullSourceSweep.summary`、`dynamicCoverage`、`linkageCoverage` 和 `unreadable`。

## 报告结构与计数

| 字段 | 含义 |
| --- | --- |
| `sourceCommit` / `sourceTree` | 本轮唯一输入快照 |
| `inputs` / `inputClosureSha256` | 实际读到的路径、blob、字节数、SHA-256；不是全仓已读声明 |
| `unreadable` | 不在树中、缺对象、超限等实际读取失败；逐项保留 |
| `environments` | 两份环境表的直接 `Environment` 节点，包含尚未接到静态入口的行 |
| `rooms` | 关卡注册、SubStage、书中历险 route/map、地图入口 identity；不等于玩家已解锁或实际游玩次数 |
| `consumers` | 具体配置/机制/已审实例绑定；环境共享声明的多个入口放在 `reachableRooms` |
| `resolvedConsumerRecords` / `consumerRoomEdges` | 至少接到一个静态房间的配置记录数 / 记录与房间的关系数；避免把共享 SWF 或环境行当作一个运行实例 |
| `assets` / `contentGroups` | 去重资源 URL / 去除顶层 Metadata 后 SWF 内容组；同组不转移迁移权限 |
| `editableSources` | 从实际根实例引用出发的编辑源闭包；与库内未使用 bitmap 分开 |
| `fullSourceSweep` | 所有背景/场景 XFL、FLA 的完整 authored 库计量、脚本信号、共享场景直接子对象；包含不可达库定义 |
| `dynamicCallsites` | 全部受支持 AS2 源中的文本匹配行，含测试/fixture 标志；可能含声明或字符串中的匹配，不声称可执行调用图或活跃消费者 |
| `linkageCoverage` | 主 XFL 导入/导出身份与配置 `Identifier` 的关联；外部运行库是否已载入另行验证 |
| `productionTasks` / `productionChain` | 生产任务注册和现有链路文件；任务不是地图、不是已安装产物 |

`candidate-unverified` 是候选状态；`retain` 是保留现有所有权；`unknown` 是未判定；`optional-decoration` 仍是 P0 的四个独立装饰绑定。所有存量 `takeover` 均为 `not-taken-over`，新装饰为 `not-a-legacy-takeover`。没有任何计数把准备好的候选算作接管。

每项消费者记录 `source`、稳定 `id`、实际资源或 linkage、源闭包与 bitmap 依赖、父容器、深度依据、矩阵/配置、mask、scroll、灯光、交互、ready/release、判定原因及房间关系。未知信息保留 `unverified`，不补造推断值。配置矩阵只是载入前变换，源脚本及动画仍可改变它。

## 语义与读取边界

- 深度只依照消费者配置和已核对的源声明。对象名称、Y 值、图层名、文件名、纯矢量、单帧都不授予 Foreground 或 native 接管权。
- 军阀六沙袋检查首帧登记函数及六条实际声明，四个 Foreground 候选与两个 WorldY 正反例共用一份图元。声明漂移、缺实例、重复实例、bitmap 或未闭合来源都会阻止候选。
- CF6 两路线各自记录 A03/A04/A05/A10/A13 的实际 foreground 消费者；候选由已审语义规则产生，并与既有 retained 消费者位置/比例/SWF 内容锁核对。不会读取不存在于输入提交的未来配置。A10/A13 及 elevator-scroll 保留原容器、mask、双 tile 和加载责任。
- `Environment.Instances/Lights/Skybox/Door` 的覆盖关系与环境表基值分开；被替换的基值不计为该房间的实际消费者。基地场景前缀按现有加载约定关联；未找到环境 key 的房间显式记录默认回退。
- XML 只解析受支持结构，拒绝 DTD/实体。ZIP/FLA 在内存中验证 size/CRC，正常 central directory 优先，Adobe 历史损坏目录使用有界 local-record fallback；规范化历史 Windows 分隔符，同时拒绝路径穿越、绝对路径和冲突成员。不会提取到文件系统。
- SWF FWS/CWS 只做有界结构解析，递归计量 sprite tag；容器 bitmap 定义数不等于消费者可达 bitmap。ZWS 或不支持格式保持未判定。
- `fullSourceSweep` 的歧义 library identity 显式留档，不采用最后写入者闭包；动态脚本仍需针对实际消费者回放。精确源文件读到不代表已发布 SWF 与其像素一致。

## #470 继承关系

`source_sweep.py` 延续 `scan_background_sources.py`、`scan_scene_objects.py` 和 `scan_foreground.py` 的全库遍历边界；SWF 内容口径与原 `inspect_swf.py` / ledger 一致。原研究包五份脚本的 SHA-256 及本次改变见 `provenance.json`。旧输出只用于基线漂移对照，不作为本轮扫描结果，也不是运行时准入清单。

本次把源行号 identity 改成路径 + layer/frame/element 结构 identity；背景烘焙类别要求实际烘焙脚本证据，单独名为“背景”的实例仍保留 unknown。分类数变化须同时看内容漂移和规则收紧，不能解释成对象增删。

详见仓内 [执行记录](../../../docs/issue-545-inventory.md) 与 [复杂层裁决](../../../docs/issue-545-complex-layer-decision.md)。
