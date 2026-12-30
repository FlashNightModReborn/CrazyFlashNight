# 公共技能库 0.7

用途是让 AI、离线模拟器、平衡分析和回归测试共用一份可重建的动作事实。它只读资源、角色表和逻辑源文件。游戏进程无需扫描 SWF。此版本没有改变 AI 行为。

## 使用

在资源库根目录用 Python 3.12 运行，只有标准库依赖。默认生成 `tmp/skill-catalog/skills.v1.json`，已在仓库忽略范围内。日常协作继续提交原有的 XFL、发布的 SWF、AS2 和配置文件，无需编辑或提交技能库。

```powershell
python -B -X utf8 -m tools.skill_catalog
python -B -X utf8 -m tools.skill_catalog --show 龙斩
python -B -X utf8 -m tools.skill_catalog --show 火凤套装_冷兵器_瞬步斩
python -B -X utf8 -m tools.skill_catalog --check
python -B -X utf8 -m unittest discover -s tools/skill_catalog -v
```

`--check` 独立重建后逐字节比较。文件缺失、过期或校验失败时返回非零，不改原件。指定 `--out tmp/old.json` 可另存基线，随后 `--against tmp/old.json --diff` 输出相对该基线的 JSON 差异。自定义输出应使用独立的 JSON 文件，不能覆盖游戏数据目录。只有默认缓存随更新保留最近一次变化的 `skills.v1.changes.json`，使用前核对其中的 `to` 等于当前 `catalogHash`。首次生成没有旧快照时没有差异可比。

### 开发者更新技能时

- 运行 [资源发布脚本](../../scripts/compile_test.ps1) 完成指定库的发布、SWF 刷新及原有验证后，自动重建。技能目录读取 `things0`、`new/Codex专用素材` 和 [动作分库清单](../things0/modules.json) 中标记 `catalog` 的工程。播放器动作工程的发布另需 [lxml 与共享件检查](../things0/README.md)。若识别到源与产物不一致，资源派生验证失败。
- [模块发布脚本](../../scripts/publish-asloader-modules.ps1) 在正常 AS2 模块发布成功后刷新。编译计划和实验构建不刷新。技能库异常会单独告警，保留编译器原有结论。
- 手动用 CS6 发布、直接改 XML 或切分支时，可以在另一个终端用 `python -B -X utf8 -m tools.skill_catalog --watch`。默认每 5 秒轮询文件状态，变动时用新进程重算，Ctrl+C 结束。未开监听也无需安装 Git 钩子，调用下方公共读取接口时会重建。
- [持续集成](../../.github/workflows/skill-catalog.yml) 在相应输入的 PR 和主线推送上从真源运行测试、生成、复核并归档。仅打包技能库，不修改仓库。开发者无需补交机器生成的派生物。
- 如果刚改完 XFL，还没有发布配套 SWF，探测到的冲突会保留上次完整快照并报错。重新发布正确的库再读即可。手动只打开旧 JSON 不会触发刷新，消费方应通过读取接口，或先运行生成器并检查退出码。

### 程序读取

```python
from tools.skill_catalog import get_catalog

db = get_catalog()                  # 批次启动时调用一次
skill = db["profiles"]["mercenary"]["龙斩"]
container = db["containers"][skill["linkage"]]
facts = container["analysis"]
if facts["coverage"] == "reviewed":
    print(skill["cooldown"], facts["firstAttackFrame"], facts["lastAttackFrame"])
    print([e["frame"] for e in facts["events"] if e["primary"]])
```

后续判断用运行时实际挂载的 linkage 和局部帧。一个批次固定同一份数据库，不在选招循环中执行生成器。其他语言可在批次前运行上述命令，再读取 UTF-8 JSON。使用归档数据时应固定其版本，避免将新参数混入旧战斗。

## 文件结构和证据边界

| 字段 | 用途 |
|---|---|
| `schema`、`catalogHash` | 格式为 cf7.skill-catalog.v1。去除 catalogHash 后按键排序、无多余空白、UTF-8、无额外换行的 JSON 求 SHA-256。校验读取见 pipeline.read_snapshot |
| `assets`、`generator` | 发布库路径、二进制摘要、注册元件清单以及生成器源码摘要。生成器文本换行规范化为 LF |
| `profiles` | 通用佣兵、虎妙专用地面表、玩家与火凤变体分开存储，另存原始选取顺序。AI 冷却单位为秒，玩家为毫秒。metadataDifferences 的值依次为实际佣兵表和参考 JSON |
| `containers` | 按实际导出名索引。普通技能、战技、替换动作、额外兵器动作分开。同名不同前缀不能合并。保留一基帧、标签、脚本帧、发布侧可识别的直接调用位置、XFL 路径与证据摘要 |
| `analysis` | 主作用、首末攻击、结束请求、条件分支、动态调用、未知项与审核范围。详见[事件说明](events.md) |
| `logic.dependencyIds` | 在当前快照的 dependencies 数组中定位源码路径、函数和散列。数字下标不跨版本复用。详见[依赖边界](dependencies.md) |
| `equipment` | 按技能名、装备内部名记录已注册刀类的基础倍率与 data_* 档位。只列有加成的项。无加成按 1 处理。火凤替换走专用逻辑，不能直接套用这里的倍率。插件和战中属性另取实际值 |
| `sourceOnly` | XFL 连续同层同元件的相同 load 脚本，在 SWF 中没有新加载事件的帧。保留记录，不重复算出手 |

按 `xfl.LIBRARIES` 逐库读取 DOMDocument 中的 Include 和实际导出名。目前包括底座、Codex 专用素材、专属战技、通用技能、通用战技。新元件无需放进旧目录。新增发布库时，需同步核对分库清单中的 `catalog` 标记、发布触发器与 CI 输入。发布侧解析 FWS/CWS 的精灵、放置、脚本、常量池和直接调用。检查元件集合、帧数、标签、非空帧脚本位置和已识别事件的帧、来源与函数名。仅存在首帧函数绑定不构成调用。

分析分为 reviewed、partial 和 unsupported。reviewed 表示已有规则覆盖当前主效入口及结束路径，不证明每次执行。未审核技能继续跟踪时间轴、脚本和依赖，保留无法解释的分支。没有识别的首次效果返回 null，消费方应保留原策略并安排核实，不可填 0 当作立即生效。新增语义规则在 events.py 添加，并补充等价和反例测试。正常改帧无需改生成器的常数。

技能依赖扫描与监视共用 `scripts/` 根目录的生产脚本清单。根目录的 `TestLoader.as` 由原生测试脚本临时装入，四个 `IronGuard` 的 Functional、TwoDogs 测试入口也只供本机夹具使用。这五个文件不参与生产依赖和重算。实际根脚本的新增、编辑和移除仍会触发检查，CI 定向检出也包含这些脚本。

## 变化和重测范围

每次扫描重建确定性目录，按受影响项增量列出重测建议。与原库一致时不重写。别用整个 SWF 的摘要变化推断所有技能都要重测。

- `timingKey` 对应编译时序、子片行为、关键帧摆放、脚本和已识别入口。逻辑或效果不明确时宁可保守多测。
- `logicKey` 跟踪已知静态函数和未解析引用，`equipmentKey` 跟踪技能对应的基础装备倍率。后者按技能保守归组，实际使用时再按构筑筛选。需要重测的变化列在 `needsCalibration`，函数变化可定位到 `updated.*.affectedFunctions`。
- `profiles.mercenary.*.selectionKey` 对应选招参数。角色冷却、距离或技能顺序变化分别报告在 `profileChanges`、`orderChanged`。纯冷却变化无需重测动画。
- `calibrationKey` 是静态证据组合。匹配时仍须核对实际构筑、运行库、技能等级和战斗条件。帧调用无法单独证明命中、收益、控制时长或实际位移。地震等待落地、龙斩跳前摇等路径不能简单换算成固定全局帧数。
- `checkPublication` 表示相对旧快照，XFL 脚本改变但编译行为摘要未变。请排查漏发布或编译器消除的无效变化。静态检查不能证明每条 AVM1 指令、参数及逻辑包与源码完整等价，特别是首次扫描没有历史基线时。AS2 源码变化会触发重算，实际运行仍需使用对应的编译成品。
