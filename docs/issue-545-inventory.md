# #545 P1：全仓现役前景清点与复跑证据

本轮完成固定源码基线的可复跑清点。**存量 native 接管数为 0**；10 个候选均未验收、未提升为接管。完整背景/场景编辑源分母已读闭合，动态行为、未解析的资源来源和运行时验证继续显式留档。

## 输入、工具与产物

- 输入提交：`f636aa1d0af6e479d1ec9a8786e75f72ff9eb2e3`。
- 输入 tree：`48d44562bd792a2216fbefce44c464f5ef6de882`。
- 唯一复跑入口：[audit.py](../tools/map-foreground/inventory/audit.py)；使用说明与 CI 分母：[README.md](../tools/map-foreground/inventory/README.md)。
- 仓内小型机器摘要：[baseline-coverage.json](../tools/map-foreground/inventory/baseline-coverage.json)；原研究脚本来源与 SHA-256：[provenance.json](../tools/map-foreground/inventory/provenance.json)。
- 完整证据包文件：`inventory.json`、`comparison-470.json`、`compare_470.py`、`reproduction.json`。开发时输出位于 `tmp/issue545-inventory/`，不写生产 `data/environment/foreground/`。

`inventory.json` 为 **43,046,937 bytes**；SHA-256：

```text
d281622639178bfb1216707504f540865e6839bc9043d2a8375c5283cbf20cfa
```

实际读取输入闭包 SHA-256：

```text
9793662dc8b9e2d40c81388a7a46ab06e4f7c2e105f00ff422558c5be8d18b25
```

这些数字属于上述输入提交。后续集成提交增加的源码/配置，应以新的 `--ref` 另生成结果。此处候选由已经核对的消费者与源语义规则提取，再校验既有 retained 身份和内容锁；没有读取未来的 cache 配置，也没有将新代码的离线测试回写成旧基线的运行验收。

## 分母与覆盖结果

| 口径 | 本轮结果 | 解释 |
| --- | ---: | --- |
| 全仓 tracked 路径 | 126,172 | 来自固定 Git tree，包含 sparse 工作区外文件 |
| 实际读取路径 | 48,683 | 每项有 blob、字节数和 SHA-256 |
| 本地缺 Git 对象 | 0 | 缺包修复后重跑，未把不可读当不存在 |
| 语料中的无效资源 URL | 14 | 原始 URL 不在树中，完整保留 |
| 背景编辑工程 | 250 | 92 XFL + 158 FLA，全部读取 |
| 场景编辑工程 | 42 | 9 XFL + 33 FLA，全部读取 |
| authored XML | 53,655 / 53,655 | 包含 FLA 内成员；不是 53,655 个仓库文件 |
| 主 XFL 库 XML | 491 / 491 | 80 个导入/导出 linkage identity |
| 关卡 XML | 243 / 243 | 已注册、未注册和 registry 都列出 |
| 环境表 | 345 | 292 stage + 53 scene 行 |
| 注册关卡名 | 221 | 按现有注册入口去重，重复目录留诊断 |
| 房间/入口 identity | 1,139 | 1002 SubStage + 72 book + 50 scene binding + 12 scene entry + 2军阀动态 Action + 1未解析入口 |
| 消费者记录 | 1,360 | 与资源文件、内容组、authored 对象分别计数 |
| 消费者—房间关联 | 1,395 | 共享环境声明可接多个房间 |
| 消费者资源 URL | 515 | 501 可读 SWF + 14 历史无效 URL |
| SWF 内容组 | 490 | 去除顶层 Metadata 后分组，分组不授予迁移权 |
| 编辑源闭包记录 | 516 | 295已闭合，221尚未找到精确来源 |
| AS2 源扫描 | 2,956 / 2,956 | 467 文件含 2,415 条匹配行，标记 test/fixture；不是执行调用图 |
| 地图生产任务 | 68 | 0 个任务包目录带 tracked 产物；任务不算安装地图 |

背景/场景目录共枚举 **518 SWF、191 FLA、101 XFL 根**。其中 458 个目录内 SWF 经真实消费者读取，另 60 个目前未连到静态消费者，仅保留索引；不能据此说它们没有前景。消费者另外涉及 skybox、movies 等目录，因此 515 个资源 URL 与 518 个目录内 SWF 不是同一分母。

## 消费者判定

| 消费者类别 | 数量 | 本轮行为 |
| --- | ---: | --- |
| 整体烘焙背景 | 1,074 | 整体保留；内部近景不因图层名或位置被拆出 |
| CF6 机制层 | 112 | 原父容器、顺序、mask、加载及退出责任保留 |
| 配置实例 | 94 | 保留 SceneManager 所有权与实际深度声明 |
| 配置门 | 10 | 保留通行/门交互责任 |
| 后景/视差层 | 60 | 44环境表声明 + 16房间覆盖；保留天空盒 owner |
| 军阀已审实例 | 6 | 四个固定 Foreground 候选 + 两个 WorldY 对照 |
| P0 可选装饰绑定 | 4 | campus-checkpoint、concert、riot、overpass；不算存量接管 |

最终决策为 **1,346 retain、10 candidate-unverified、4 optional-decoration**。这里 `unknown` 消费者决策为 0，只表示全部已有保留/候选策略，绝不表示其行为和来源全部已知：221 个精确编辑源仍未解析，70 个使用 `Identifier` 的消费者未从主 XFL 索引得到唯一绑定，动态脚本和 authored unknown 另列。

10 个候选逐个保留 identity：军阀 `门右沙袋2/3`、`门左沙袋2/3` 四个实例；CF6 `historical/type61 × A03/A04/A05` 六个 foreground 消费者。军阀1号左右沙袋与四个候选共用沙袋图元，但必须保留 WorldY；对象共用图元不共用迁移权限。

A10/A13 foreground、elevator-scroll、实时灯及医院混合来源保留原实现。尤其不能把游戏内 Foreground band 当作 native 顶层：军阀固定深度与世界效果层的相对关系仍由 Flash 父级和深度空间决定。复杂层逐项裁决见 [P3 文档](issue-545-complex-layer-decision.md)。

每个消费者保留路径、稳定 identity、资源/linkage、源闭包/bitmap 依赖、父级、深度依据、矩阵/placement、mask、scroll、lights、interaction、ready/release、判定理由和房间关联。矩阵未知或载入后可改变时明确保留边界，不把默认矩阵当最终像素真值。

## 全库语义未决项与历史问题

共享场景 53 个导出符号、768 个 authored 直接子对象，分类为 4 fixed-Foreground、2 WorldY、268 interaction/unit、44 world-sorting-script、**450 unknown**。导出符号与 authored 对象并不自动证明所有玩家流程都可达；库存图元也不作为运行绘制成本。

295 个闭合编辑源中，204 个存在可达 bitmap，91 个矢量闭合。完整库里闲置 bitmap 与消费者可达 bitmap 分开记录；“矢量闭合”本身也不授予 native 迁移权。

本轮 `--strict` 没有身份/配置契约错误，但保留 300 条诊断：221 个精确编辑源未解析、76 个重复 library identity、2 个重复注册目录、1 个已注册却无对应 XML 的 `突围` 入口。重复 library identity 分布在历史 FLA 中；原文件都已读，歧义闭包不采用“最后写入者”，仍需源责任人判定。注册入口缺 XML 保留为未解析房间，不猜测删除。

14 个无效 URL 为：

```text
flashswf/avp1_2_BG.swf
flashswf/avp1_3_BG.swf
flashswf/avp1_5_BG.swf
flashswf/avp1_7_BG.swf
flashswf/gk12_5_BG.swf
flashswf/gk19_1_BG.swf
flashswf/gk19_2_BG.swf
flashswf/gk19_3_BG.swf
flashswf/gk19_4_BG.swf
flashswf/gk19_5_BG.swf
flashswf/nyxssd_1_BG.swf
flashswf/nyxssd_2_BG.swf
flashswf/nyxssd_3_BG.swf
flashswf/斯巴达战场.swf
```

没有把上述 URL 自动改写成 `flashswf/backgrounds/...`，也没有改动关卡配置。所有已有读取结果和缺失原因都在完整清单中保留。

## 与 #470 研究包的漂移对照

原研究基线为 `25f59930dd4bf4d4f9f88de7a7122c66638f04b8`。本轮继承其全背景/全场景源扫描边界，使用固定 Git blob、标准库、有界 FLA/SWF 解析和消费者根闭包重新计算；旧输出只作为对照。

| 可比较口径 | #470 原基线 | 本轮 |
| --- | ---: | ---: |
| 背景 XFL / FLA | 85 / 158 | 92 / 158 |
| 场景 XFL / FLA | 9 / 33 | 9 / 33 |
| stage / scene 环境行 | 286 / 53 | 292 / 53 |
| 关卡 XML | 241 | 243 |
| 环境表 Skybox | 40 | 44 |
| 场景导出符号 | 53 | 53 |
| authored 场景对象 | 766 | 768 |
| CF6 foreground 消费者 | 10 | 10 |
| 生产任务 | 68 | 68 |

新增7个背景 XFL 为六个 deep-zone 工程及 `gk24_6_BG`。旧研究读取的 44,440 个输入，本轮 **全部覆盖**，其中 44,419 内容相同、21 内容漂移；逐路径 SHA 对照在 `comparison-470.json`。

旧 unknown=397，本轮=450，不能把差额解释为“新增53个未知对象”。本轮收紧背景烘焙分类：仅名为“背景”的52个实例不再被直接确认为 bake target；同时存在真实内容漂移和其他分类变化。旧阶段背景引用数覆盖所有 XML `Background` 节点，而本轮房间是注册/配置 identity，这两个数不做直接增减比较。

## 验证与剩余运行验收

30 个自包含 fixture 已通过，覆盖源缺失、重复身份、内容漂移、可达/不可达 bitmap、同源不同迁移权、无深度授权、环境覆盖、ZIP CRC/size/descriptor/路径边界、SWF Metadata/压缩差异与真实内容差异、两次确定性输出。完整扫描和第二个独立进程的全量 `--check --strict` 都以 0 退出，**43,046,937 字节完全一致**；机器摘要 `validation` 与证据包 `reproduction.json` 记录命令和结果。这是同一 checkout 的新进程复跑，不声称独立 checkout 或 Windows 重现。

CI 只运行 fixture；云端完整扫描另有真实文件分母。两者都不包含 CS6 编译、AVM1 播放、Windows Host、WGC/D3D、遮挡顺序、性能或用户感知验收，不能用于提升候选。此文件不改变 P0 的四项装饰，也不重新生成任何历史 SWF。
