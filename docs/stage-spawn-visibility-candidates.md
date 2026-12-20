# 刷怪可见位置候选台账（CFN-464）

本页只裁决候选范围。完整逐条 JSON/CSV、输入 SHA-256、全部分支/难度、四类风险与离线 HTML/SVG 由工具重跑生成；历史白名单不是实机安全证明。

## 输入与复跑

冻结 `main`：`090146ec153209ebb09f4f8e026ba5a710e90b82`，tree：`879e636c748d3802fc55ea0617b6f785e0c62f7f`。未使用 2026-10-21 的旧 report 数字。`--revision` 通过 Git 对象逐件读取冻结字节，不创建另一检出。候选默认读取工作区，例外文件始终读取当前治理版本并单独记录 SHA-256。

```bash
python -X utf8 -B tools/audit-stage-spawn-visibility.py --revision 090146ec153209ebb09f4f8e026ba5a710e90b82 --check --output /tmp/cfn464-baseline
python -X utf8 -B tools/audit-stage-spawn-visibility.py --check --output /tmp/cfn464-candidate
python -X utf8 -B tools/test-stage-spawn-visibility.py
```

交付索引：[机器摘要与冻结输入清单](reports/CFN-464/spatial-audit-summary.json)、[五场景离线审查图](reports/CFN-464/spatial-review.html)、[受治理例外](../data/stages/spawn-visibility-exceptions.json)、[本地交接](reports/CFN-464/NATIVE_HANDOFF.md)。完整输出留指定输出目录，不提交大样本。

## 新扫统计与解释

| 项目 | 冻结基线 | 候选 |
|---|---:|---:|
| 全部关卡 XML | 241 | 241 |
| GameStage XML | 221 | 221 |
| XML 子图 | 1013 | 1013 |
| 现役书籍定义 | 5 | 5 |
| XML Enemy 来源去重条目 | 8278 | 8278 |
| 含分支、席位与几何锚点的空间记录 | 11555 | 11555 |
| front 来源条目 | 33 | 33 |
| 高危来源/分支/类别项 | 385 | 383 |
| 未审阅的新高危项 | 0 | 0 |

风险项按记录、分支和类别统计，不是同时在场敌人数；同一来源可同时属于多类。`front` 为 33 个来源、11 个 XML，书籍定义中为 0。视口覆盖 1024/1366×576、倍率 1/.85/1.25、左右朝向及初始/两端站位；这是 `HorizontalScroller` 初始 snap 公式的离线预测，不是实时镜头采样。安全包络使用 `|dx|<160 && |dZ|<64`，并明确分别保存两轴距离与欧氏距离。

| 风险类别 | 基线记录数 | 候选记录数 | 处置 |
|---|---:|---:|---|
| 墙环之外 (`beyond_ring`) | 5 | 5 | 仅台账，保留原坐标 |
| 行走区外 300px 墙环 (`boundary_ring`) | 332 | 332 | 仅台账，保留原坐标 |
| 动态/侧边有限探针屏内或近距 (`dynamic_visible_or_near`) | 6619 | 6619 | 引擎候选收口，原生待证 |
| 碰撞多边形内/偏移极值 (`inside_collision_polygon`) | 140 | 140 | 仅台账，保留原坐标 |
| 旧 front 配置 (`legacy_front`) | 33 | 33 | 引擎候选收口，原生待证 |
| Start 后首波屏内定点 (`start_fixed_visible`) | 207 | 205 | 仅台账，保留原坐标 |
| 中后波/长延迟/重复的裸定点 (`unexplained_fixed_or_point`) | 1146 | 1146 | 仅台账，保留原坐标 |
| WaveFinished 后屏内定点 (`wave_dialogue_fixed_visible`) | 15 | 15 | 仅台账，保留原坐标 |

`legacy-dynamic-probes` 始终表示冻结旧公式的有限探针，服务于存量配置审计与新增配置门禁，不冒充新 resolver 的执行结果；新解析器由真实 AS2 源执行测试与待执行的原生 suite 验证。碰撞使用既有 even-odd 几何函数；bias 只在两轴同时非零时生效。边界矩形不等于完整角色碰撞盒，更不等于导航可达。

## R1 自动阈值

同构口径为：现役索引/直载、阻塞 Start 对白、首波敌对显式 singleton、Delay≤1000ms、初始 1024/scale1/朝右视口内。去重得到 **48 个子图**；进一步只取带 boss HUD 且无登场动画的保守子集也有 **8 个**。因此触发 A，不能声称因少于 5 而走 B。

源码冻结可行性审查发现三姐妹独立 `onClipEvent(enterFrame)`/时间轴路径不能靠现有暂停权威安全覆盖；依工单自动降级 A→B，不新增 preplaced 或平行暂停状态机。具体反例与原生边界见本地交接。

候选只将摇滚公园 SubStage 4 的 PlayerX 1114→400，PlayerY、三姐妹、出生点、火焰灯、箱子与开场动画均不动。这增加接敌间距，**没有解决所有视口下的可见凭空出现**：1024/scale1 左端仍能看见 x1007 的吉他，1366 或缩小视口覆盖更多演员。唯一仍命中的候选吉他项有独立精确指纹和未解决说明；没有白名单整份文件。

### 同构子图逐项裁决

下表每项保持显式坐标。P1 表示需要独立演出/出现方式裁决；仅摇滚公园追加入口间距样板。对每项工具都保存完整坐标源、开场动画、参考视口与不可解见证。`PlayerX-only` 的不可解是相机几何交集结论，不是把所有关卡视觉判成失败。

| 关卡 | SubStage | 固定演员数 | 无登场动画 boss 数 | 开场动画 | PlayerX-only | 候选处置 |
|---|---:|---:|---:|---|---|---|
| 副本任务/总备处站清理.xml | 0 | 2 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 副本任务/新人救援.xml | 1 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 副本任务/新人救援.xml | 2 | 4 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 副本任务/新人救援.xml | 4 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 副本任务/新人救援.xml | 5 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 副本任务/新人救援.xml | 6 | 2 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 地下2层/诺亚前线基地兵工厂.xml | 5 | 4 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 地下2层/诺亚前线基地哨岗.xml | 6 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/军阀前线基地.xml | 3 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/军阀据点.xml | 3 | 1 | 1 | 有 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/军阀秘密基地.xml | 0 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/军阀秘密基地.xml | 1 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/军阀秘密基地.xml | 4 | 1 | 1 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/基地.xml | 3 | 2 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/基地.xml | 7 | 2 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/残垣断壁.xml | 2 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/残垣断壁.xml | 3 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地房顶/残垣断壁.xml | 4 | 2 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/A兵团试炼场.xml | 5 | 1 | 1 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/压制摇滚公园.xml | 4 | 7 | 1 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/堕落城下水道入口.xml | 0 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/堕落城保卫战.xml | 1 | 2 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/堕落城保卫战.xml | 2 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/堕落城保卫战.xml | 3 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/摇滚公园.xml | 4 | 3 | 3 | 有 | 参考视口存在不可隐藏点 | P1：仅 PlayerX400，视觉问题保留 |
| 基地车库/革命军哨所.xml | 0 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地车库/黑铁会.xml | 0 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地门口/地铁站隧道.xml | 0 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地门口/地铁站隧道.xml | 2 | 10 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地门口/地铁站隧道.xml | 5 | 2 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地门口/废城环线.xml | 0 | 4 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地门口/废墟武器店.xml | 3 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地门口/超市废墟.xml | 1 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 基地门口/闹市区.xml | 3 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 试炼场深处/电子战接入设备间.xml | 3 | 1 | 0 | 有 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 试炼场深处/电子战接入设备间.xml | 5 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 试炼场深处/电子战接入设备间.xml | 6 | 1 | 0 | 有 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 试炼场深处/试炼场深处入口.xml | 0 | 1 | 1 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 试炼场深处/锯刺陷阱.xml | 0 | 5 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 诺亚前线基地深处/武器仓库.xml | 7 | 1 | 1 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 诺亚前线基地深处/研究院.xml | 2 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 诺亚前线基地深处/研究院.xml | 5 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 诺亚前线基地深处/防御地带.xml | 3 | 3 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 黑铁会总部/黑铁会总堂.xml | 5 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 黑铁会总部/黑铁会火凤堂内部.xml | 3 | 3 | 1 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 黑铁会总部/黑铁会翅虎堂内部.xml | 3 | 8 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 黑铁会总部/黑铁会翅虎堂外围.xml | 2 | 6 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |
| 黑铁会总部/黑铁会黑龙堂内部.xml | 3 | 1 | 0 | 无 | 参考视口存在不可隐藏点 | P1：仅台账，保留原坐标 |

## CF6 重扫与 Fixed158

两本现役 runtime 各 21 张地图（TUTORIAL 与 A01–A20）；A22 不再作为独立地图，仍存在合并后的阶段语义。`cf6-sting` 没有 Fixed158；`cf6-type61` 的固定席位/身份均为 158。所有 `slot.x/y` 与父 SpawnIndex 单独入账，不将父出生点坐标误认成席位位置。

| Fixed158 父 SpawnIndex | 席位数 |
|---|---:|
| `0` | 38 |
| `1` | 62 |
| `left` | 2 |
| `right` | 1 |
| `2` | 43 |
| `-1` | 5 |
| `3` | 7 |

本轮两本的几何探针各只有 1 个 `boundary_ring`：A17 第 4 波首条显式敌军 `(1153.024, 386.9013)`；不修改、不把将来挤出当作已验证。其余 CF6 固定席位、玩家、商人、出生点及波次/支援探针未命中本次静态多边形或墙环风险。A06 与 A17 均按当前缩放重新检查，不能继承旧报告结论。此结论只覆盖记录的点与 bias 极值，不证明整条路径/整个人物碰撞体可达。

Fixed158 坐标/身份/父索引联合摘要 SHA-256：`94495623e1dcc2dd5436cb9d8e1c68c0edb4535461c81b637980322b0abd7a61`。本单不改 CF6 数据；`Cf6SoldierActions` 可见性与 lease 合同继续由现役实现负责。

## 动态生成与旁路

《修理大学》常规/精英波次由 BookRunRules 生成 `right`；Boss 支援按 `right/left` 交替。废城独行由 WastelandRecruitRules 轮转 `spawnRefs`，并可从锚点生成带载体的钻头出口；工具枚举空间替代集合，不抽一颗 seed 伪称覆盖全部随机局。Cf6BossEncounter 的普通/nextPhase 支援及 Fixed158 子席位分别入账。

下表为剔除注释、测试、生成物与历史证据后的 **23 条现役独立 .as 直调**；XFL 内联代码只在本单取证范围审阅，不把全仓未物化资产冒称已逐件扫描。每条保留自管合同，未自动归并至 WaveSpawner。测试/历史命中另存在 `bypasses.json`。 补充只读 XFL 取证见 [INLINE_SPAWN_EVIDENCE.md](reports/CFN-464/INLINE_SPAWN_EVIDENCE.md)：已检 3,553 XML 路径中另有 6 个调用点（含 3 个 transform 工具源内嵌副本），未检 81,537 路径明确标为 unknown，不能宣称已穷尽全仓旁路。

| 来源 | 行 | 分类 | 自管合同 / 后续 |
|---|---:|---|---|
| `scripts/引擎/引擎_aka_作弊码.as` | 51 | 作弊/修改器 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/引擎/引擎_aka_作弊码.as` | 632 | 作弊/修改器 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/引擎/引擎_lsy_战宠系统.as` | 322 | 佣兵/战宠 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/merc/ArenaCalibrationService.as` | 978 | 标定测试模式 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/merc/MercSpawner.as` | 447 | 佣兵/战宠 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/scene/NewcomerRescueController.as` | 245 | 演出观察者 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/scene/NoahMotherEncounter.as` | 180 | 召唤/分裂 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/scene/WarlordActionEncounterService.as` | 1410 | 战斗敌军 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/ui/ModifierPanelService.as` | 595 | 作弊/修改器 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/ui/ModifierPanelService.as` | 642 | 作弊/修改器 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/类定义/org/flashNight/arki/unit/UnitAI/Custom/ArmorBreakZombieController.as` | 220 | 换形/继承 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_关卡回调函数.as` | 257 | 战斗敌军 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as` | 74 | 主角 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as` | 99 | 主角 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as` | 119 | 佣兵/战宠 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as` | 191 | 战斗敌军 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as` | 284 | 战斗敌军 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_场景转换.as` | 328 | 战斗敌军 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/关卡系统/关卡系统_lsy_非人形佣兵刷新系统.as` | 107 | 佣兵/战宠 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/单位函数/单位函数_lsy_敌人特殊函数.as` | 45 | 召唤/分裂 | 保留既有权威与位置；不随普通增援挪动 |
| `scripts/逻辑/装备函数/主唱光剑.as` | 323 | 召唤/分裂 | 保留既有权威与位置；不随普通增援挪动 |
| `tools/cf6-elder-assets/ElderTransform.as` | 47 | 换形/继承 | 保留既有权威与位置；不随普通增援挪动 |
| `tools/cf6-guard-assets/GuardTransform.as` | 51 | 换形/继承 | 保留既有权威与位置；不随普通增援挪动 |

## 高危存量子图台账

下表按「文件 / 子图 / 风险类」合并展示全部 385 个高危来源/分支项；精确 XPath/JSONPath、指纹与逐项审阅状态见例外文件和 `findings.json`。P1：出现方式/玩法裁决；P2：几何与载体核验；P3：由引擎治理后原生回归。**本轮额外 XML 机械修复为 0**，没有为凑完成度挪动未知载体。

| 文件 | 子图 | 风险类 | 来源/分支项 | 优先级与候选 |
|---|---:|---|---:|---|
| books/wasteland-recruit.json | 12 | `inside_collision_polygon` | 1 | P2：核载体/碰撞，保留坐标 |
| 副本任务/92式装甲副本.xml | 1 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 副本任务/AVP.xml | 12 | `beyond_ring` | 1 | P2：核载体/碰撞，保留坐标 |
| 副本任务/AVP.xml | 13 | `beyond_ring` | 1 | P2：核载体/碰撞，保留坐标 |
| 副本任务/制霸黑铁会.xml | 2 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 副本任务/制霸黑铁会.xml | 4 | `legacy_front` | 2 | P3：resolver 原生核验，保留配置 |
| 副本任务/制霸黑铁会.xml | 5 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 副本任务/制霸黑铁会.xml | 6 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 副本任务/密林中央.xml | 1 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 副本任务/总备处站清理.xml | 0 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 副本任务/总备处站清理.xml | 1 | `inside_collision_polygon` | 1 | P2：核载体/碰撞，保留坐标 |
| 副本任务/新人救援.xml | 1 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 副本任务/新人救援.xml | 2 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 副本任务/新人救援.xml | 4 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 副本任务/新人救援.xml | 5 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 副本任务/新人救援.xml | 6 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 地下2层/禁区边缘.xml | 1 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 地下2层/被偷袭的基地.xml | 0 | `inside_collision_polygon` | 15 | P2：核载体/碰撞，保留坐标 |
| 地下2层/被偷袭的基地.xml | 1 | `inside_collision_polygon` | 14 | P2：核载体/碰撞，保留坐标 |
| 地下2层/被偷袭的基地.xml | 2 | `inside_collision_polygon` | 15 | P2：核载体/碰撞，保留坐标 |
| 地下2层/被偷袭的基地.xml | 3 | `inside_collision_polygon` | 12 | P2：核载体/碰撞，保留坐标 |
| 地下2层/被偷袭的基地.xml | 4 | `inside_collision_polygon` | 18 | P2：核载体/碰撞，保留坐标 |
| 地下2层/诺亚前线基地兵工厂.xml | 0 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 地下2层/诺亚前线基地兵工厂.xml | 1 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 地下2层/诺亚前线基地兵工厂.xml | 3 | `legacy_front` | 3 | P3：resolver 原生核验，保留配置 |
| 地下2层/诺亚前线基地兵工厂.xml | 5 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 地下2层/诺亚前线基地哨岗.xml | 0 | `legacy_front` | 4 | P3：resolver 原生核验，保留配置 |
| 地下2层/诺亚前线基地哨岗.xml | 4 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 地下2层/诺亚前线基地哨岗.xml | 6 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 坠毁战舰/坠毁的飞船入口.xml | 0 | `inside_collision_polygon` | 13 | P2：核载体/碰撞，保留坐标 |
| 坠毁战舰/坠毁的飞船外围.xml | 4 | `inside_collision_polygon` | 13 | P2：核载体/碰撞，保留坐标 |
| 基地房顶/军阀前线基地.xml | 3 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/军阀据点.xml | 3 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/军阀秘密基地.xml | 0 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/军阀秘密基地.xml | 1 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/军阀秘密基地.xml | 4 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/基地.xml | 3 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/基地.xml | 4 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/基地.xml | 5 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/基地.xml | 6 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/基地.xml | 7 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/残垣断壁.xml | 2 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/残垣断壁.xml | 3 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/残垣断壁.xml | 4 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/难民营地.xml | 0 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地房顶/难民营地.xml | 1 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/A兵团试炼场.xml | 5 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/压制摇滚公园.xml | 4 | `start_fixed_visible` | 7 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/堕落城下水道入口.xml | 0 | `legacy_front` | 2 | P3：resolver 原生核验，保留配置 |
| 基地车库/堕落城下水道入口.xml | 0 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/堕落城保卫战.xml | 1 | `start_fixed_visible` | 8 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/堕落城保卫战.xml | 2 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/堕落城保卫战.xml | 3 | `start_fixed_visible` | 6 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/堕落城保卫战.xml | 4 | `start_fixed_visible` | 5 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/大学城周边.xml | 0 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/大学城周边.xml | 3 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/据点M.xml | 1 | `inside_collision_polygon` | 4 | P2：核载体/碰撞，保留坐标 |
| 基地车库/据点M.xml | 1 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/据点M.xml | 2 | `legacy_front` | 3 | P3：resolver 原生核验，保留配置 |
| 基地车库/摇滚公园.xml | 3 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 基地车库/摇滚公园.xml | 4 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/摇滚内战.xml | 0 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/摇滚内战.xml | 1 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/摇滚内战.xml | 2 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/摇滚内战.xml | 3 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/摇滚内战.xml | 4 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/革命军哨所.xml | 0 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/革命军哨所.xml | 1 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地车库/黑铁会.xml | 0 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/医院.xml | 2 | `inside_collision_polygon` | 5 | P2：核载体/碰撞，保留坐标 |
| 基地门口/地铁站隧道.xml | 0 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/地铁站隧道.xml | 1 | `inside_collision_polygon` | 1 | P2：核载体/碰撞，保留坐标 |
| 基地门口/地铁站隧道.xml | 2 | `start_fixed_visible` | 11 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/地铁站隧道.xml | 5 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/废城环线.xml | 0 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/废城环线.xml | 2 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/废墟武器店.xml | 3 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/第三集结点.xml | 1 | `start_fixed_visible` | 2 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/超市废墟.xml | 1 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 基地门口/闹市区.xml | 3 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 异界战场/飞船入口.xml | 0 | `inside_collision_polygon` | 12 | P2：核载体/碰撞，保留坐标 |
| 异界战场/飞船监视点.xml | 4 | `inside_collision_polygon` | 13 | P2：核载体/碰撞，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 2 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 3 | `inside_collision_polygon` | 1 | P2：核载体/碰撞，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 3 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 5 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 6 | `beyond_ring` | 1 | P2：核载体/碰撞，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 6 | `inside_collision_polygon` | 1 | P2：核载体/碰撞，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 6 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 7 | `beyond_ring` | 1 | P2：核载体/碰撞，保留坐标 |
| 试炼场深处/电子战接入设备间.xml | 7 | `legacy_front` | 3 | P3：resolver 原生核验，保留配置 |
| 试炼场深处/试炼场深处入口.xml | 0 | `start_fixed_visible` | 5 | P1：独立出现方式裁决，保留坐标 |
| 试炼场深处/锯刺陷阱.xml | 0 | `start_fixed_visible` | 5 | P1：独立出现方式裁决，保留坐标 |
| 诺亚前线基地深处/尸母巢穴.xml | 1 | `legacy_front` | 1 | P3：resolver 原生核验，保留配置 |
| 诺亚前线基地深处/尸母巢穴.xml | 7 | `beyond_ring` | 1 | P2：核载体/碰撞，保留坐标 |
| 诺亚前线基地深处/指挥部外围.xml | 1 | `inside_collision_polygon` | 1 | P2：核载体/碰撞，保留坐标 |
| 诺亚前线基地深处/武器仓库.xml | 7 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 诺亚前线基地深处/研究院.xml | 2 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 诺亚前线基地深处/研究院.xml | 5 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 诺亚前线基地深处/防御地带.xml | 0 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 诺亚前线基地深处/防御地带.xml | 3 | `start_fixed_visible` | 8 | P1：独立出现方式裁决，保留坐标 |
| 诺亚前线基地深处/防御地带.xml | 5 | `start_fixed_visible` | 4 | P1：独立出现方式裁决，保留坐标 |
| 诺亚前线基地深处/防御地带.xml | 7 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 黑铁会总部/被攻击的黑铁会.xml | 0 | `legacy_front` | 3 | P3：resolver 原生核验，保留配置 |
| 黑铁会总部/被攻击的黑铁会.xml | 3 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 黑铁会总部/黑铁会总堂.xml | 5 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 黑铁会总部/黑铁会火凤堂内部.xml | 3 | `start_fixed_visible` | 3 | P1：独立出现方式裁决，保留坐标 |
| 黑铁会总部/黑铁会火凤堂外围.xml | 0 | `legacy_front` | 2 | P3：resolver 原生核验，保留配置 |
| 黑铁会总部/黑铁会火凤堂外围.xml | 2 | `legacy_front` | 2 | P3：resolver 原生核验，保留配置 |
| 黑铁会总部/黑铁会翅虎堂内部.xml | 3 | `start_fixed_visible` | 8 | P1：独立出现方式裁决，保留坐标 |
| 黑铁会总部/黑铁会翅虎堂外围.xml | 2 | `start_fixed_visible` | 6 | P1：独立出现方式裁决，保留坐标 |
| 黑铁会总部/黑铁会黑龙堂内部.xml | 3 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |
| 黑铁会总部/黑铁会黑龙堂外围.xml | 0 | `start_fixed_visible` | 1 | P1：独立出现方式裁决，保留坐标 |

## 门禁与证据边界

`--check` 只接纳精确受治理指纹。新增 `beyond_ring`、碰撞、多余/无效坐标、Start 后首波屏内显式点、front 或窄图越界 back 均非零退出；改变已有高危项的坐标、环境、玩家入口、阵营、时间或难度也需重新审阅。无关注释/行号变化不触发误报。重复例外、缺理由/分类/状态、无效指纹同样失败。

13 个专注回归包含真实 CLI 坏样本注入、碰撞/NaN/单轴坐标、Start/front/back、CaseSwitch/难度/行号、Fixed158 精确锚点、bias 极值、距离三分量、旁路分类以及冻结 Git 字节复读。共享解析器仅增加可选字节/索引读取钩子；原 12 个容量测试全部通过。

离线审查图为点几何预测，完整 Flash 图像、开场电影重新定位、碰撞层实际变换、角色包围盒、AI 抢跑、暂停后首帧和战斗手感仍待原生候选编译与 AgentHarness。不得由 --check=0 推导 e2e_verified、promoted 或 standard_entry_verified。
