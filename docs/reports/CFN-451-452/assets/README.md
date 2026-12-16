# 资产计数收口与原生发布交接

> 本文记录 2026-12-15 的冻结候选。后续主线已补齐 Cfx 类，保卫战子图 1 上限改为 12。最新编译结果、对应输入与测试结论以[本地复验](../LOCAL_RESULTS.md)为准。

冻结基线：`0f9229fa13f1777dd849354b5f804e9a22e7989d`。本报告为云端源码与已发布字节码的只读/候选证据，不代表 CS6 已编译、原生 AVM1 已运行或 SWF 已发布。

## 结果

- 实际迁移 30 个美术作者中的 296 组相邻双减法：68 个 XFL XML、18 个 ZIP-FLA，共 86 个文件。原外层条件、经验/死亡统计、贴尸、动画、卸载行为保持不变。新增桥 `_root.敌人函数.释放波次计数(unit)` 由统一计数账本维护幂等释放。
- 295 组标准后缀写入原本均含 `已加经验值` 门禁；无 `_deInitialized` 或 `StaticDeinitializer` 调用。另 1 组是 wings 死亡片段 `onClipEvent(load)` 的前缀 `--`；保留它原有电梯死亡计数、声音及动画。
- 冻结当前 main RSL 图实读 95 个作者（49 个 FLA）。迁移后已定位生产导出/文档摆放祖先中的原始写入为 0；24 个旧脚本保留，其中 20 个无导出或文档摆放祖先，4 个属于未加载的收割者历史作者。
- 所有 FLA 均复用 #438 Adobe ZIP 编辑链：只重压缩目标 XML 成员，未改 local records 逐字节一致，CRC 验证通过，中央目录既有长度偏差和容器形式保持。文本可审阅差异见 `counter-source-patches.diff`；逐文件/成员哈希见 `counter-asset-mutations.json`。
- 本单父流程另有 noCount/换形收口：things4 已在上述 30 作者内，things5、Codex光头保安素材、Codex老头素材另增 3 个作者，因此实际美术发布目标为 **33**，不能漏掉 things5。

## 审计与编辑边界

扫描器 `tools/cfn-451-452/audit-wave-counter-assets.py` 读取当前工作树源与冻结 Git 对象；#438 inventory 仅为别名定位起点。相对该 inventory 变更过的 FLA 及工作树修改 FLA 会在建图前重新读取当前 PublishSettings，其余定位对象有相同 Git blob 身份；每个实际到达的作者还会重新读取当前 profile/成员/导出与实例引用。`author-alias-check.json` 保留对额外非美术变更 profile 的核对。

识别注释、字符串属性、后缀/前缀减法；只有已审查的两种精确相邻双减法形状可自动改写。其它写法会作为未处理写入使应用失败。跨脚本/non-script XML 结构比较、目标计数与字节边界检查均为 fail-closed。7 个边界测试覆盖注释/日志、receiver、BOM、前缀 wings 回归、未处理字符串属性写法、未加载作者保留。

```sh
python3 tools/cfn-451-452/test-wave-counter-assets.py
python3 tools/cfn-451-452/audit-wave-counter-assets.py --check --output /tmp/cfn-counter-current.json
```

`--check` 仅对已定位可编辑作者的裸写归零负责。`--require-complete` 还要求没有作者缺口；当前 loaded legacy 军阀火焰兵仍没有作者来源，故完整作者覆盖门会退出 2。这是覆盖声明边界，不应把没有现役生成入口的素材自动定为当前波次阻断。

## 已加载的军阀火焰兵 legacy

当前 `things-new.fla` 导入 `军阀火焰兵.swf`，但冻结单位注册唯一输入 `data/units/units.json` 没有该 spritename。配置普查代理交叉核对 8,379 条 GameStage（含内联/事件）、717 条书籍 stage、77 条动态池引用均未命中；data/stages、data/units、scripts 的源码文字检查也未命中。静态证据不排除任意动态拼接素材调用。

对冻结 SWF 用 FFDec 21.1.1 只读导出完整 140 个 AVM1 action block，与现役严格 SWF tag 读取器数量一致。证实 10 个死亡脚本中有 20 个真实 `GetMember → Decrement → SetMember`，并非仅常量池字符串：Sprite 123 的 14/46/78/110 帧，Sprite 180 的 54/118/172 帧各 2 个 action。导出 181 在第 89/105 帧分别摆放 123/180。10 份反编译 action 均在同一死亡分支后调用 `add2map` 与 `removeMovieClip`；pcode 可逐行复核。

本单不改该 SWF；在未来给它新增生成注册前，需定位/恢复可维护作者、迁移这 10 组计数并完成原生发布。完整字节码哈希、action 路径、父子摆放证据见 `loaded-legacy-flamethrower.json` 与 `warlord-flamethrower-pcode/`。

复现只读命令（输入必须是待核的实际 SWF）：

```sh
java -jar tools/ffdec/ffdec-cli.jar -onerror abort -format script:pcode -export script /tmp/cfn-flamethrower-pcode flashswf/arts/new/军阀火焰兵.swf
java -jar tools/ffdec/ffdec-cli.jar -onerror abort -export script /tmp/cfn-flamethrower-as flashswf/arts/new/军阀火焰兵.swf
java -jar tools/ffdec/ffdec-cli.jar -swf2xml flashswf/arts/new/军阀火焰兵.swf /tmp/cfn-flamethrower-tags.xml
```

## 保留的历史作者

`收割者无人机` 未进入当前 RSL 图；原 XML 仍有两处内容字符错误和一个 MobileSettings 语法错误。当前使用的方舟收割者来自 `素材库-诺亚新敌人`，其计数已迁移。历史作者保留原样，具体解析失败、哈希见 `excluded-reaper-source.json`。tools/cf6-vehicle/source/actions 和 cf6-scene-completion/source-evidence/actions 是只读提取证据；DeathEventComponent 的同名减法是整段注释，不构成施工来源。

## 上游生成来源

阿蒙使用 things4 donor，蛮蛮使用 things7 donor；这两处真源已随生产作者迁移，未在运行时包一层兼容减法，也未改历史提取快照。当前阿蒙生成入口重新构造 273 个符号，原始计数写入 0、桥调用 2；但完整生成结果与现有手工扩展作者已有漂移（38 个 Include 和非该入口拥有的眷属组），因此没有覆盖现役作者或重刷旧 manifest。`amon-counter-generation.json` 明确区分这项计数防复发证据和完整素材重生成。

蛮蛮则完成 R4 全量重建：82 符号 +4 工程文件全部逐字节等于现役候选，12 个 R4 分件检查及原音频输入门通过。只刷新 `native-manifest.json` 的 donor SHA 和 `Symbol 1120.xml` donor member SHA；美术输出写入 0，无新增发布目标。前后收据证据见 `manman-receipt-refresh.json`。

可重复只读验证两条已审查路径：

```sh
python3 tools/cfn-451-452/verify-wave-counter-donors.py --output /tmp/cfn-counter-donors.json
```

该工具只有显式 `--refresh-manman-receipt` 才会刷新 donor 收据，且必须先通过全部输出逐字节相等和全部非 donor 输入一致检查。默认只生成验证报告。候选最终复验结果见 `donor-verification.json`。

## 原生发布闭包

机器表 `art-publish-closure.json` 包含当前真实 profile、Target/VerifySwf、变更原因、profile 与源码 SHA-256。必须与包含桥和 WaveSpawnLedger 的 asLoader 候选一起在本地发布/暂存验收；单独把新美术与旧 asLoader 混用不成立。

本单没有改变这些美术的 RSL 导入/导出关系或注册结构，因此本表不因计数/退役脚本变化要求重编主入口或 things-new。asLoader 完整拆包、测试宿主和 8cfx 前提仍以主交接报告为准。

| 作者入口 Target | 原生校验 VerifySwf |
|---|---|
| `flashswf/arts/new/3XD做的npc/3XD做的npc.xfl` | `flashswf/arts/new/3XD做的npc.swf` |
| `flashswf/arts/new/Codex光头保安素材/Codex光头保安素材.xfl` | `flashswf/arts/new/Codex光头保安素材.swf` |
| `flashswf/arts/new/Codex老头素材/Codex老头素材.xfl` | `flashswf/arts/new/Codex老头素材.swf` |
| `flashswf/arts/new/伊恩的素材.fla` | `flashswf/arts/new/伊恩的素材.swf` |
| `flashswf/arts/new/偷吃屑鱼坟头贡品/偷吃屑鱼坟头贡品.xfl` | `flashswf/arts/new/偷吃屑鱼坟头贡品.swf` |
| `flashswf/arts/new/公共素材位0/公共素材位0.xfl` | `flashswf/arts/new/公共素材位0.swf` |
| `flashswf/arts/new/军阀新人物合集/军阀新人物合集.xfl` | `flashswf/arts/new/军阀新人物合集.swf` |
| `flashswf/arts/new/原体融合生物/原体融合生物.xfl` | `flashswf/arts/new/原体融合生物.swf` |
| `flashswf/arts/new/小绿人人物文件.fla` | `flashswf/arts/new/小绿人人物文件.swf` |
| `flashswf/arts/new/尾上世莉架.fla` | `flashswf/arts/new/尾上世莉架.swf` |
| `flashswf/arts/new/彩蛋支线.fla` | `flashswf/arts/new/彩蛋支线.swf` |
| `flashswf/arts/new/拼命之王.fla` | `flashswf/arts/new/拼命之王.swf` |
| `flashswf/arts/new/柜员女僵尸/柜员女僵尸.xfl` | `flashswf/arts/new/柜员女僵尸.swf` |
| `flashswf/arts/new/武装JK.fla` | `flashswf/arts/new/武装JK.swf` |
| `flashswf/arts/new/漆黑噤默.fla` | `flashswf/arts/new/漆黑噤默.swf` |
| `flashswf/arts/new/素材库-下水道怪物.fla` | `flashswf/arts/new/素材库-下水道怪物.swf` |
| `flashswf/arts/new/素材库-牛仔支线/素材库-牛仔支线.xfl` | `flashswf/arts/new/素材库-牛仔支线.swf` |
| `flashswf/arts/new/素材库-诺亚新敌人/素材库-诺亚新敌人.xfl` | `flashswf/arts/new/素材库-诺亚新敌人.swf` |
| `flashswf/arts/new/蓝环章鱼烧.fla` | `flashswf/arts/new/蓝环章鱼烧.swf` |
| `flashswf/arts/new/蛙型仿生僵尸.fla` | `flashswf/arts/new/蛙型仿生僵尸.swf` |
| `flashswf/arts/new/诺亚军阀实验体.fla` | `flashswf/arts/new/诺亚军阀实验体.swf` |
| `flashswf/arts/new/诺艾尔/诺艾尔.xfl` | `flashswf/arts/new/诺艾尔.swf` |
| `flashswf/arts/new/闪三兄贵.fla` | `flashswf/arts/new/闪三兄贵.swf` |
| `flashswf/arts/new/阿特拉斯素材.fla` | `flashswf/arts/new/阿特拉斯素材.swf` |
| `flashswf/arts/new/魔神菲尼克斯.fla` | `flashswf/arts/new/魔神菲尼克斯.swf` |
| `flashswf/arts/new/魔神锡蒙利.fla` | `flashswf/arts/new/魔神锡蒙利.swf` |
| `flashswf/arts/new/魔神阿蒙/魔神阿蒙.xfl` | `flashswf/arts/new/魔神阿蒙.swf` |
| `flashswf/arts/new/鳄嘴兽人.fla` | `flashswf/arts/new/鳄嘴兽人.swf` |
| `flashswf/arts/things3/things3.xfl` | `flashswf/arts/things3.swf` |
| `flashswf/arts/things4/things4.xfl` | `flashswf/arts/things4.swf` |
| `flashswf/arts/things5/things5.xfl` | `flashswf/arts/things5.swf` |
| `flashswf/arts/things6.fla` | `flashswf/arts/things6.swf` |
| `flashswf/arts/things7.fla` | `flashswf/arts/things7.swf` |

本地验收需检查 33 个发布输出均由相应当前作者/当前 profile 生成，运行桥已在 asLoader 注入，死亡/动画保留/换形/noCount/友军退场按统一票据释放；云端字节边界检查不能替代 CS6 对 FLA 容器的打开与发布检查。
