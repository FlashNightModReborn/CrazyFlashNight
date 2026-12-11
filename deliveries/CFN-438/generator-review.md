# R4：资产生成真源与防复发

冻结基线：`45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1`。

## 实际复发路径与施工

| 生产入口 | 作者真源与输出 | 本次处理 |
|---|---|---|
| `tools/t600-assets/build.py` | `things1/LIBRARY/敌人-终结者T800.xml` 和其递归依赖 → `Codex终结者素材` 的三套完整体/断体 | 修 donor 的混合 Button，保留 self-hit；修三个生成根；复制前使用精准 guard。重建 203 个文件，与候选一致，检查时写入生产美术文件数为 0。 |
| `tools/cf6-manman-assets/build.py` | `things7.fla` donor 图与 baked 覆盖、批准 SVG/audio → `Codex蛮蛮素材` | 修 donor 与生成根的旧 Button 职责；在复制/改名前核验完整 Button 类型表；guard 纳入 buildInputs。临时目录重建全部 117 个文件，逐字节匹配候选。 |
| 手工作者/共享模板 | `things0/1/2/5`、多个 new 作者内的 `怪物通用模板` 等 | 按生产引用闭包修真源，保留模板的有效自击和动画；对同名未挂载历史作者登记 E。后续复制这些现役模板不再带入本次旧职责。 |

修源之前，两条实际生成入口均因旧按钮被新门拒绝，原文保存在 generator-initial-check.json（仓库路径：`docs/reports/CFN-438/generator-initial-check.json`）。修源后确定性重建结果见 generator-verification.json（仓库路径：`docs/reports/CFN-438/generator-verification.json`），最终只读复验见 cloud-checks/generator-determinism.log（仓库路径：`docs/reports/CFN-438/cloud-checks/generator-determinism.log`）。它们证明源头与候选对应，不能代替 CS6 发布。

蛮蛮旧 manifest 还含一个**基线已有的 shared writer 摘要滞后**：`tools/cf6-zombie-assets/build.py` 的现役文件与旧回执不符。没有为本单修改共享 writer。刷新器先证明它逐字节等于冻结 Git 源，再在全部 117 个文件重新生成且匹配之后更新 receipt；允许更新的输入/输出路径固定在脚本内，不能把任意当前输出 hash 抄入以掩盖差异。音频生产源保持原身份。首次刷新记录与最终无漂移复验分别保留。

## 相邻装配入口的边界

| 工具 | 已核对的复制/生成行为 | 裁决 |
|---|---|---|
| `tools/two-dogs-assets/build.py` | 递归克隆 `things1/敌人-僵尸1-狗` 图 | 当前 donor/生成图不含本单废弃 Button；不增加无关生成差异。 |
| `tools/warlord-dog-assets/build.py` | 同源僵尸犬行为/动作与批准分件组合 | 当前根无本单旧 Button；不改。 |
| `tools/amon-assets/build.py` | γECHO 完全体与 `things4/敌人-硬化僵尸` 两个 donor 图 | 两套现役 donor 与生成图未命中本单旧职责；不改。 |
| `tools/cf6-zombie-assets/build.py` | SVG/稀疏层/显式脚本生成新单位；被多条工具链共享 | 不以全局关键词硬门扩大到所有生成器；本次仅两条真实复发入口接门，避免其它 manifest 连锁漂移。 |

全量作者 inventory 仍覆盖上述输出和上游作者，不以“生成工具未改”推导“没有检查”。只对证据支持的复发路径增加门。

## 审计门的准确含义

`scripts/tools/xfl/legacy_mouse.py` 只检查 **DOMSymbolInstance 上的真正 native Button 行为**：类型可显式声明，也可继承库定义；需出现实际鼠标事件和旧属性访问/旧光标跳帧。注释、日志字符串、碰撞 area 不构成命中。混合职责只报告需要审查，不自动删除。

既有 `scripts/tools/xfl/audit.py` 增加显式 `--retired-mouse` 第九项；前八项检查保持原样。它用于已维护的战斗资产生产闭包，不把历史归档、测试 fixture、两个尚保留的 UI 兼容消费者变成全仓库构建阻塞。

正反例覆盖纯旧 Button、定义继承的 Button、合法 self-hit/NPC/招募/战宠/门/箱体、混合职责不自动删除、碰撞 area、注释和日志字符串、旧光标标签、组合事件中的后序 press。独立复核还实际调用 audit CLI 验证：不带选项保持原行为，带选项才拒绝旧按钮。

本单没有运行时遍历、禁用重刷、新鼠标监听、每帧分配、Mouse Picking 或新输入权威。静态净减可计数，不能据此声称 FPS 已提高。
