# E01–E04 原生微实验夹具

本目录是隔离测试输入。云端仅验证生成、XML 结构和源码约束，**没有 CS6 编译或 FP20 运行结果**。
它不加载游戏、不访问玩家存档、不写生产文件，也不生成或修改 SWF 字节。

## 与统一入口集成

统一入口调用 `generate_micro(repo_root, out_dir, identity, sink_source=None)`。
`out_dir` 必须不存在或为空；建议为当轮 `tmp/cfn-503/<run_id>/micro/`。
返回值含精确 `xfl`、`swf`、被选 `cases`、源码及生成文件摘要。
生成结果使用仓内 TestLoader 的已存在发布配置为模板，改成独立输出、AS2、独立绝对类路径。
它不覆盖共享 `scripts/TestLoader.as`，也不依赖共享 scratch。

身份要求 `run_id`、`build_id`、完整 `source_commit` 和 SHA-256 `fixture_digest`。
`micro_profile` 取 `smoke` 或 `full`，对应 24 或 62 项刺激；省略时为 `full`。
`sink_source` 是统一工具提供的帧脚本，它在身份赋值之后、suite 之前内联。
脚本可从 `_root.cfn503Identity` 读取 nonce、端口和身份。
也可通过 `identity.sink_as_path` 读取同一脚本，但直接传源码更方便保持输入闭包。

原生运行调用由统一 runner 负责：真实 CS6 GUI 将独立 XFL 发布为 SWF，随后显式选用 FP20 projector。
CS6 自带 Test Movie 的实际 Player 版本可能不是 20，不能代签 FP20 实验。
编译需本轮 Compiler `0/0`、零 32K 重试和正确 SWF；原生结果还需实际 EXE/SWF 路径与摘要。
沿用仓库、机器级锁和未知结果恢复合同，不删除锁、marker 或备份来重试。

## 记录协议

每行 `CFN503|<JSON>` 包含 `schema_version`、四项身份、`experiment`、`case_id`、`variant`、
`event`、`frame`、`phase`、`sequence` 和 `fields`。
`suite_begin.fields` 报告 `System.capabilities.version`、`playerType`、`os` 和静态槽位校准结果。

若 `_root.cfn503Record(row)` 存在，suite 把普通 Object 记录交给它缓冲；
`suite_end` 后调用 `_root.cfn503Flush()`。默认不在刺激调用栈做 trace I/O；
`trace_enabled=true` 仅用于额外诊断。无 sink 时退回 trace，证据等级仍由实际运行身份决定。
没有 `fscommand("quit")`，统一 runner 仅可收束自己启动且仍匹配身份的 projector。

`cases.json` 是用例列表及必要事件真源。各项固定产生
`case_begin → before → stimulus → after → settled → case_end`，中间允许构造、load/unload 及多 handler 记录。
`case_end.status=PASS` **只表示夹具刺激有效且观测窗口完整**；不等于某个架构假设为真。
无法构造、未触发、身份缺失或超时为 `INCONCLUSIVE`，不能当成反例被否定。
实验结果解释应比较正反控和具体字段，而不是仅消费 PASS。

## 覆盖与判别信号

| 实验 | 实际刺激 | 关键观测 |
|---|---|---|
| E01 | 同名/异名、静态改名、交换深度；保留静态 placement 或 goto 空帧后 attach；script/enterFrame | `by_name`、`slot_zero`、`old_static_slot`、`swapped_slot` 的 token/name/depth，flush 前后及独立绘制样本 |
| E02 | remove 后同名重建、改名重建、异名/异深度负控、故意用旧引用删除、已核 token 槽位删除、foreign token 拒绝删除 | 捕获的旧普通 Object token 与旧 MC 引用当前 token、引用相等、槽位匹配、晚回调写权及最终图像 |
| E03 | 静→动、动→动、动→静、静→静、pose-only 复用；baseline/rename/stable-host 三变体 | 名称/槽位/旧新 token、回调、父级路径、复用保持；stable-host 只显示拓扑影响，不签生产资产合同 |
| E04 | script、class onLoad、多个 enterFrame handler、setInterval(0/33)；显式 remove/实例 unload、隐式 goto、父卸载、同 phase 二次重建；禁回调负控 | 删除请求与回调分离、handler 之间是否派发、级联、三帧后物理/渲染状态、迟到旧身份 |

`frame` 由最高层测试时钟记录，`phase` 是探针所在观测点，**不是直接读取 AVM1 内部 dispatcher**。
多 handler 的 `actor_already_fired` 必须为真才可讨论 interleave；若顺序不符，保留结果并判该子观察不充分。
每个实验独占一个 unit 与已知槽位，其他实验不共享 `man` 路径或 token。
初始空帧和初始静态 placement 使用不同的库符号，避免“纯动态”对照一开始已被待卸载静态体污染。

构造时生成的普通 Object token 是观测标记。记录同时保留 MC 引用行为，**不预设引用保持对象身份**。
E02 的 `foreign_slot` 不删除未知实例；`unguarded_old_ref` 故意只在隔离世界展示错误删除的后果。
E03 stable-host 极小变体维持外层 `man`，更换内部 `pose`；真实玩家 `_parent`、攻击区域与装扮合同尚未迁移或验证。

## 物理真值与探针影响边界

快照包含名称、深度、父级、坐标、边界、独立 token 和已知槽位。
任何一个字段、引用相等或回调数均不能单独证明物理删除。
在三帧观测窗口结束后才用 `BitmapData.draw` 读取两块保留区域的像素：
静态红块为 `0xC03030`，动态绿块为 `0x30B040`；x=12/92、y=12 是采样点。
**同调用栈及同 phase 的快照不执行 draw**，避免渲染采样改变待研究时序。
这是已知两块矩形的独立绘制证据，不冒充真实角色 body 数量或全树枚举。

没有持续枚举显示树，也没有延迟以改变某个 case 的刺激顺序。
有限监视器只在 N+1、N+3 采样，最多 30 帧终止等待；真实 setInterval 是 E04 的被测相位，不是生产兜底方案。
三帧内缺少 unload 只能证明**有界缺失**。它用于复核历史 T10–T21，不能单凭有限窗口宣称回调永远不来。
被测对象保留在独立 projector 中，便于复看；suite 不通过隐藏、清空、延迟删除来让结果变绿。

## 云端检查范围

已可执行的检查包括：生成 XFL、解析全部 XML、核对 linkage/库引用、核对 AS2 BOM、检查用例 ID/事件列表及身份输入。
这些不能替代 CS6 语法编译、SWF 函数体大小检查、真实 FP20 行为或 E05–E09 真实资产实验。
原生编译失败是夹具问题，保留首因后只修测试输入；不得借机改生产实现。

已有原生先验见仓库 `agentsDoc/as2-load-timing.md` 的 T10–T21 和
`agentsDoc/as2-anti-hallucination.md` 的 MovieClip 同路径重定向说明。
本夹具测量其在当前构造、相位与槽位条件下的适用范围；差异应回交条件 ADR，不能以历史文本覆盖新证据。
