# #541 R7：作者输入、SBC 参数关系和同源碰撞对照

本轮解除历史数值对当前创作输入的误锁，保留工程接口与明确的诊断 fixture。所有结果都是源码/源资产检查；CS6、Flash Player 20、声音跨库链接、真实碰撞观感与帧时仍为 **NOT_RUN**。当前生产 SWF 未改，40/136 未作玩法裁决。

## 1. 哪些可改，哪些仍受工程门约束

| 内容 | 当前来源 | 回归检查的关系 |
|---|---|---|
| A24 斩杀、SBC 威力、蓄力帧、各档倍率/速度/预算、射速、发射声音 | 对应物品 XML；插件来自其实际数据 | 输入到槽位/每发属性的投影正确、显式 0 不丢失、模板不被原地改写、一次结算 |
| 枪口、动画 placement、SBC area、爆炸 kind/powerMultiplier/fallbackPower/zRange | `tools/sam4-weapons-assets/assembly.json` | 生成 XFL 与当前配方一致；接口恰好一个；依赖可达；数值有限、矩阵非退化 |
| 蓄力/滚行音源路径、PCM 内容和长度 | `tools/issue541/audio-sources.json` + 对应 WAV | 两个稳定 linkage、实际输入 PCM 与 XFL DAT 一致、可停止/暂停；不要求旧 hash 或 800 ms |
| XL2 色彩、宽度、长度、时长 | 当前 `bullets_cases.xml` | 当前投影正确，fallback 真正走标准路由；合法 RGB 包括黑色 0，宽度/时长必须正且有限 |
| 历史三方行为、固定伤害/矩阵诊断样本 | 明确冻结的版本或 fixture | 保留精确 oracle，不能悄悄读取今天的 XML 后仍要求历史数字 |

`restoredPlacement` 是现有配方字段名，R7 将其按当前作者输入核验，不再把最初恢复的六个数字写死在检查器。SVG 的输入 hash 仍属于当前装配清单的完整性校验；编辑 SVG 时应更新当前清单，不修改历史取证文件来伪装旧版本。

### A24 的实际关系

独立用例修改真实 XML 文本，执行 **0/3/5/8/12 × 长枪/手枪/手枪2 × KM 插件有无** 共 30 组；另执行当前 XML 的 6 组。每组经真实 PropertyOperators、DressupInitializer、ShootInitCore、BulletInitializer 和 ExecuteDamageHandle。

武器与 KM 型消声器采用 `max(武器斩杀, 插件斩杀)`，再加明确的非武器基础来源；不会相加两次，也不从另两个槽位或泛用旧字段偷值。每发显式覆盖 `斩杀=0` 保持 0。阈值测试覆盖严格下方、恰好边界、上方；盾容量只消费一次，重复处理不再次支付剩余 HP。非 A24/SBC 槽位保留自身数值。

本组 **386 个断言**通过。将 max 改成加法、把 `!== undefined` 改成真值判断，均被实际执行的变异负控拒绝。旧候选的固定 A24=8 断言在合法 XML=5 时真实失败；该复现只引用旧断言与当前夹具依赖，不冒充完整历史运行。

## 2. SBC 的 13500 有两个职责，均不动态读取 XML

原 `SBC_BASE_POWER` 同时承担目标 HP 门槛基准与非法伤害回退，注释又把它称为物品威力，造成错误依赖印象。实际 `canSbcPierceTarget(target, stage)` 从未接收物品威力。R7 保持现运行数字和行为，只拆成：

- `SBC_PIERCE_HP_BASE = 13500`：独立的目标 HP 政策输入，乘各目标类型/档位倍率。
- `SBC_DAMAGE_FALLBACK = 13500`：只在弹体威力缺失或非法时兜底。正常伤害用当前物品威力与蓄力投影。

因此，编辑物品 `<power>` 会改变本发伤害，但不会暗中改变哪些敌人可以被穿透。若作者以后希望门槛随伤害增长，需要明确改变这条关系；不能凭两者目前恰好相同就自动捆绑。

用例从修改后的 XML 解析 9000/18000/27000 及当前威力，逐档检查伤害和目标门槛；另设 HP 基准 9000、伤害回退 7777 的独立输入，杀死“HP 意外改读伤害回退”的变异。旧测试把 XML 必等 13500 当权威，在合法 9000 时实际失败，现已被关系测试替代。旧 13500/1.2×/4/8/15 等诊断样本仍保留，并明确是固定输入。

### 当前开火语义

未满蓄松手按当前档位发射；达到满蓄立即自动发射；继续按住会再次蓄力。自动发射后的同次按压续蓄在松手时取消，不补发一档炮弹。物品说明已与这一现役行为一致。

当前 XML、短蓄力+慢射速、分数蓄力帧+非默认射速均通过真实 ShootCore/控制器；每组改枪口位置、角度和比例，检查实际射击坐标、音效/枪火输入、模板不变、提交/扣弹一次、续蓄和取消。暂停、装备替换、世界替换都会取消无效蓄力并停声。

## 3. 声音长度属于当前素材

标准 SFX 路由仍没有单 voice stop，SBC 继续使用同库 anchor 下的局部 `Sound`。新 `getDuration()` 仅供只读诊断，未改变播放业务或热路径。源码检查读取当前 WAV 的 RIFF 实际时长，并覆盖 20/53/1250/3500 ms 的额外输入，验证暂停位置、循环取余、毫秒转秒、真正 stop、缺 linkage 可见阻断。

原生 probe 不再要求滚行声固定 800 ms，也不要求第 18 帧的位置大于零。它按实际 duration 和采样进展检查；短循环恰好回到零可通过，完全采样混叠会输出 `INCONCLUSIVE`，需要换起始相位重新观察。源码中毫秒直接传给 Sound.start 的变异仍独立被拒绝。原生试听和跨库 attachSound 仍未执行。

## 4. 同一真源的 40/136 临时对照

```bash
python -B -X utf8 tools/issue541/sbc-collision-compare.py --output tmp/issue541-r7-collision
python -B -X utf8 tools/issue541/sbc-collision-compare.py --output tmp/issue541-r7-collision --materialize-xfl
```

工具从同一当前 recipe/build/SVG 生成 4 个受管临时版本；不会修改 production XML 或 SWF，不调用 CS6。可选物化复制当前 Antigravity XFL，给每份设独立发布目标和指回当前 AS2 库的正确相对 PackagePaths。发布目标用现役 `asset_paths.published_output` 解析，位于各变体的 `native-xfl` 父目录，例如 `area40/CFN541-SBC-comparison.swf`；manifest 记录同一个实际目标。每份保存 recipe、XML hash、manifest 和比较回执；重新物化时若该发布目标已存在、XFL 内有旧 SWF 或无关文件会停止，避免混入旧产物。

第一组只改炮弹 area 矩阵，**其余 362 个生成 symbol、该弹的外观层、动作脚本、物理半径和爆炸参数逐字节一致**。第二组保持 area40，只改消失帧爆炸 Z 范围为 120/360，与当前 240 样本比较。四个爆炸参数已放入原有 `bullets.cannonball.explosion`；默认生成的全部 363 个 XML 与改前当前源逐字节一致。

### area 实际控制什么

`area` 是独立的单位方框元件经过当前 hitbox 矩阵后的局部区域。AABBCollider 读取 `area.getRect(gameworld)`，并在 root 旋转/缩放改变时重取边界，其余帧走平移缓存；队列还有 Z 投影和目标资格门。**可见球体大小、贴地物理半径、area 和最终爆炸是四个不同输入。** 球体/火衣的体型投影不重写 root 或 area；物理半径来自当前炮弹轮廓与 scale，再乘 root Y 缩放。消失帧新建普通爆炸属性包，锁定本发伤害来源，使用自己的 kind/倍率/回退/Z，不复制 SBC 接触 ledger，也不由 area 推算爆炸尺寸。

源级对照使用显式固定诊断场景：二档、基值 1200、root 90%、出生 `(0,30)`、地面 100、目标半宽/半高 6、HP 100000、竞技场佣兵穿透类别。90% 是本次输入，不声称所有实战炮弹默认如此。运行真实 Sam4SbcProjectile、AABBCollider 和 BQP.settleHit；`getRect`、显示树、声音为声明端口。

| 场景 | area40：几何接触/实际命中 | area136：几何接触/实际命中 |
|---|---:|---:|
| 飞行正中 `(200,40)` | 2 / 1 | 6 / 1 |
| 飞行擦边 `(200,90)` | 0 / 0 | 6 / 1 |
| 地面滚行 `(600,80)` | 2 / 1 | 7 / 1 |
| 多目标 `(200,40)、(250,90)、(600,80)` | 实际命中 2 个 | 实际命中 3 个 |

有效框为 36 与 122.4。八次运行均经过 53 个有效帧，轨迹逐帧相同，终点普通爆炸 payload 相同，单目标重复覆盖没有再次扣直接/附冲伤害。源级总计 **1111 个断言、3 个真实语句变异拒绝**，约 7 秒；隔离 XFL 物化约 8 秒。结果说明该固定场景的差异来自 area，不证明哪个尺寸手感正确。

爆炸阶段执行实际普通队列的 Z 门代码片段，平面包络使用固定 `[-100,-100,100,100]` 诊断框并让目标投影中心一致，以单独观察 Z；120/240/360 各自的精确边界均排除。它没有测量高压爆炸原生 artwork 的包络，也没有重放完整目标缓存/多边形队列，因此不把它写成实战爆炸范围验收。

### 原生对照必须补齐的记录

使用相同三包、正式 AS2、素材源、30 fps、射手/目标与输入序列，先只替换 area40/136 两份临时资源；记录出生和滚行时真实 root scale、`area.getRect(gameworld)`、目标 bounds/Z、命中顺序、盾/HP、一次终止与爆炸。分别观察正中、擦边、滚行重触、多目标，再在固定 area 下换 Z 组。补录可见球和接触包络的一致性、枪口/握把/背负、音画及 P50/P95/P99；当前均 **NOT_RUN**。

## 5. 可独立复跑的门与历史语义

```bash
node tools/issue541/test-r7-author-content.cjs --candidate-only
python -B -X utf8 tools/issue541/test-r7-author-assets.py --candidate-only
python -B -X utf8 tools/issue541/check-assets-and-fixtures.py
python -B -X utf8 tools/issue462/audit-sbc-assets.py --candidate-only
node tools/tests/issue462-sbc.cjs --candidate-only
node tools/tests/issue462-xl2.cjs --candidate-only
node tools/issue541/test-sbc.cjs --candidate-only
```

作者内容门为 **388 外层断言 + A24 嵌套 386**，full 模式增加旧 A24/SBC 数值误锁复现后为 392 外层；资产变体为 candidate 28 / full 29 个断言，另含独立接口子断言。正向改四枪矩阵、area136、独立爆炸字段、两条新路径/波形/长度 WAV；负控覆盖重名枪口/动画/area、错误矩阵/链接/依赖、退化几何、错发的爆炸倍率/回退、非法爆炸参数、缺失音源、重复 linkage、错误 PCM 格式。

`audit-sbc-assets.py --candidate-only` 只验证当前作者输入→当前 XFL，历史部分明确 `SKIPPED_HISTORY`。默认模式另外从 `2cfc5a…` 精确读取 1140 个冻结输入 blob，在新进程运行同版 generator/helpers/SVG/reference/library，保留已知的 XPML21 与地狱火箭两项历史差异。这里的全部 library XML 确被旧 validate_closure 读取作 itemID/export 冲突检查；未复制 PNG 预览、媒体、缓存或无关目录。实际精确 blob 物化约 0.38 秒，历史生成约 0.97 秒。

旧数值/矩阵“改前失败”是局部历史断言复现；完整历史门仍要求对应版本全部依赖。默认 full 模式不会把缺 Git blob 标成通过；浅克隆每日门使用明确 candidate-only。回执见 `evidence/r7-author-content.json`、`r7-author-assets.json`、`r7-sbc-collision.json`、`r7-author-validation.json`。

## 作者只需决定的内容

1. 按原生同源对照选择 SBC 接触包络与可见球的关系，并选择需要的爆炸范围/伤害表现。当前 40 和恢复 136 都保留为实验输入，未裁决。
2. 确认当前满蓄自动发射、按住续蓄、松手取消续蓄的操作语义及音画/背负体验；若希望另一种手感，明确新内容目标。

其余路径规范、来源更新、接口完整性、幂等生成、一次结算、暂停/退役、缺链接阻断和发布身份核验，由工程门直接检查。作者修改合法 XML、配方或声音无需逐项请主程序员审批；修改后重新生成、回归并按相关原生门签收即可。

临时产物路径回归已纳入 `author-assets` 日常门，可独立运行 `python -B -X utf8 tools/issue541/test-sbc-output-paths.py`。它在受管临时 XFL 中模拟真实目标与旧错误目录的文件存在性，并撤销真实输出 guard 作负控；不写 SWF。该12断言不以临时路径字面值约束作者的正式发布 owner。
