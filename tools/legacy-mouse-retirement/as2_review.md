# #438 R2/R3：AS2 依赖治理与嵌入脚本施工说明

冻结基线：45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1。

本候选删除旧全鼠标执行分支及其对键盘流程的否决条件；现役 AI、受控单位、键盘承接、暂停、场景身份和空间准入继续由原有代码裁决。没有新增运行时 Button 禁用器，也没有改写拾取管线或 C# Mouse Picking。

## 1. 覆盖口径

as2_inventory.py 枚举冻结 Git 树中所有 .as 和 .as.template，共 2,970 个文件，覆盖整个仓库而非只扫 scripts。除 scripts/tools/launcher 的 2,968 个文件外，还包含 data/items/equipment_mods/test_loader.as 与 flashswf/movies/修理大学章节/chapter.as。候选从工作树读已落地文件；部分未物化且未修改的文件从同一冻结 HEAD 的 Git blob 读取，来源和 SHA-256 均逐文件记录。冻结、候选均须 read=2,970、missing=0。

as2-inventory.csv 是逐路径、行号、词项、读写类别、源码哈希的引用账本；as2-inventory.json 记录覆盖、来源及计数。路径分类只辅助导航，不能把 production_source 或关键词命中当作可达性证明。嵌入 XFL/FLA 脚本、Button 实例、SWF 导入边由资产清册另行覆盖，二者不能混为一个资产数量。

本次复核包括：

- 显式字段、字符串下标、_root 的通用下标访问，以及 EvalParser / PrattEvaluator 等动态入口。
- _root.全鼠标控制、_root.控制目标全自动、_root.集中攻击目标、命令、攻击目标及详细菜单相关字段。
- 旧光标标签和世界鼠标坐标。注释、测试、派生包、历史源与作者源码分列。
- WarlordActionEncounterService 的 snapshotGlobals → keys/values → restoreGlobals 动态别名链；不能只看初始化处就把全自动字段当作废弃项。

## 2. 实际生产 AS2 改动

| 作者源码 | 变更 | 保留的约束 |
| --- | --- | --- |
| scripts/逻辑/单位函数/单位函数_lsy_主角行走状态机.as | 持枪、双枪、拳刀、手雷四状态删除全鼠标否决条件 | 操控编号、全自动 AI、combat admission、跨越/电梯/载具动作所有权 |
| scripts/类定义/org/flashNight/arki/scene/BattleDoorInput.as | offer、controlMask、actionScope 删除三个旧模式否决条件 | session/connection、epoch、frame、world/actor 身份、按键版本、准入、暂停、intro、出生首帧承接 |
| scripts/类定义/org/flashNight/arki/scene/StageManager.as | 删除旧门 onPress 安装、鼠标点击准入、hover 光标分支；键盘路径直接使用既有门承接 | 世界/门/manager/token 身份、允许通行、目标帧、HP、area/脚点命中、转场受理后才播放门动画 |
| scripts/引擎/引擎_lsy_常数.as | 保留全鼠标=false 初始化并注明兼容边界 | 未重发独立 SWF 的显式 == false 消费者 |

四个生产 .as 合计增加 17 行、删除 41 行，净减 24 行。所有修改后的 .as 保留 UTF-8 BOM。没有顺手重构 StageManager.nextStage、现役鼠标代理、拾取交互或技能释放生产代码。

冻结基线中的关卡系统_lsy_场景转换.as 已不含全鼠标执行分支；没有套用旧 Pro 记录中的过时补丁。

## 3. 删除与保留的依据

### 可退役执行路径

基线作者 AS2 中，全鼠标字段除初始化外的 13 处执行引用集中于上述四行走状态、BattleDoorInput 三处和 StageManager 六处。候选生产作者 AS2 只剩显式 false 初始化。将残留值人为置 true，也不应复活鼠标移动、鼠标走门或禁用键盘承接；专项测试正以这一反例验证。

通用调试入口仍可以写任意 _root 路径。引擎_aka_作弊码.as 的 EvalParser.setPropertyValue 以及 PrattEvaluator 是通用执行能力，不构成旧全鼠标模式的受支持入口，也不能被“没有找到常量赋 true”替代审阅。它们保持原样。

### 必须保留的现役依赖

| 字段或桥 | 具体消费者与别名证据 | 本次决策 |
| --- | --- | --- |
| 控制目标全自动 | AIEnvironment.isFullAuto；EnemyActionInputService / EnemyActionRuntime；敌人/佣兵 AI；WarlordActionEncounterService 生成前置 true、控制绑定置 false，且按 keys 数组快照/恢复 | 现役 AI/输入权威，保留 |
| 集中攻击目标 | AIEnvironment.getFocusTarget；敌人 AI 和佣兵 AI 通过 aggroSet 发布目标；HeroCombatBehavior 读取该环境 | 保留，不能因部分旧 Button 写入被删就删除消费者 |
| 命令 | 常数初始化；佣兵 AI 从 _root.命令投影到 _parent.命令；AIEnvironment.getCommand | 保留 |
| 攻击目标 | 单位 AI、仇恨、遭遇生成与现役战斗选择广泛读写；WarlordActionEncounterService 初始清为“无” | 保留单位战斗字段 |
| 全鼠标=false | 旧独立 SWF/XFL/FLA 的键盘分支使用显式 == false；源码退役不等于所有二进制已重发 | 保留兼容值；发布闭包与运行证据完成前不删属性 |
| NativeMenuBridge | 主工程的查看详细菜单/修改详细菜单实例仍 attach/detach；buildCompat 通过 parent[name]、_compatByName[name] 承接同名对象 | 保留兼容桥与 __nativeExt.enabled=false；这些占位从不发布原生菜单 |
| NPC功能菜单 | 同一桥的现役 NPC show/hide/action 链；各素材 SWF 的旧调用仍落在同名兼容对象 | 完整保留 |
| 手型攻击 | arki/cursor/MouseProxy.as 保留标签到 attack 的兼容映射；映射和通用鼠标代理不是此次旧 Button 执行分支 | 保留接口，不改命中代理 |
| 世界鼠标坐标 | 旧移动读取在已审脚本中删除；门出生函数中的历史坐标写入及源码注释保留，避免连带改写出生/外部 SWF 兼容契约 | 不把无新读取等同于已完成外部二进制兼容闭包 |

详细菜单及查看用户ID、菜单MC对应名的 AS2 零命中不能证明所有资产调用消失；清理判断必须连同嵌入脚本和导入关系。NativeMenuBridge 的可见性处理是既有兼容实现，本次没有借它增加运行时禁用逻辑。

### 混合 Button 的受控自击确实可达

实际调试入口是引擎_aka_作弊码.as 的 #change:兵种名，而非旧交接记录所写的 #unit。它设置 _root.特殊操作单位；ControlledEnemyLifecycle.createSpawn(root, gate) 通过 root 别名读取该值并选择受控单位种类。

因此，T800 等 Button 中“控制目标等于本实例且 HP>0 时 gotoAndStop(被击)”不能归为纯无效脚本。资产线对该精确混合脚本保留自击职责，删除其旧鼠标选敌/指令/hover 部分。Button 原生命中体是否仍拦截其他对象，仍需原生事件验收；这与脚本文本退役是两种证据。

## 4. XFL/FLA 内嵌脚本规则

as2_frame_rules.py 仅接受人工审阅的 15 个冻结脚本 SHA-256；遇到未知全鼠标脚本会失败。as2_frame_scripts.json 保留完整 before/after、原因、每个工程/成员/帧/图层位置，不按关键词批量重写未知脚本。

共 28 处脚本，分布于 7 个作者工程、11 个 XML 成员，合计净减 744 行脚本：

| 工程 | 变更脚本数 | 行为 |
| --- | ---: | --- |
| flashswf/arts/things0 | 8 | 佣兵 NPC 及主角女旧时间轴：退役鼠标追踪、保留键盘/暂停/攻击/联网 |
| flashswf/arts/new/素材库-牛仔支线 | 1 | 仅移除旧模式对 controller 的早退条件 |
| flashswf/arts/new/雾人装备调整 | 1 | 旧门退役鼠标准入、hover、click-only handlers；键盘和转场保留 |
| flashswf/arts/new/小绿人人物文件.fla | 3 | 行走与双击跑旧鼠标分支 |
| flashswf/arts/new/尾上世莉架.fla | 6 | 行走与双击跑旧鼠标分支 |
| flashswf/arts/new/漆黑噤默.fla | 8 | 行走与双击跑旧鼠标分支 |
| flashswf/levels/wuxianguotu_1.fla | 1 | 生产共享场景门退役旧鼠标准入/hover；资源与转场逻辑不扩改 |

Symbol 115 不是可整删的 mouseDown 处理器：普通键盘模式中的点击会向 aa 历史追加 m，打断键盘双击/指令。候选保留该副作用，只去掉旧模式对 passive 排他的绕过，并删除 mm 双击跑分支；现役 passive 下仍由共享输入投影独占方向双击。49 项嵌入脚本行为测试专门覆盖这一边界。

wuxianguotu_1 在冻结 Git 树没有同名 XFL 作者；生产源是 .fla，且由主工程直接 RSL 导入其 .swf，不能把这次门修改放进历史排除表。

资产落盘由专用 XML/FLA 工具完成；本规则程序不修改资产。实际候选已通过文本多重集校验：11 个成员中的 28 个 after 脚本全部存在，全部对应 before 已消失。校验不依赖易被前序 Button 删除改变的旧 script_index。

## 5. 验证与反例

| 验证 | 当前结果 | 冻结对照/限制 |
| --- | --- | --- |
| tests_as2.js：实际 StageManager/BattleDoorInput/行走函数提取 | 73/73 | 同一测试对冻结源 54/73，19 项失败证明旧路径与旧否决仍可被触发 |
| as2_frame_tests.js：15 组实际嵌入 before/after 逻辑 | 49/49 | 冻结 before 19/49，30 项失败；涵盖键盘/暂停/AI/联网/门资源与混合点击副作用 |
| as2_frame_rules.py --verify-candidate | 11 成员、28 脚本全部吻合 | 证明被测文本已落盘；不是 AVM1/原生命中证据 |
| tools/test-battle-door-input.js | 13/13 | 既有输入函数提取测试 |
| tools/resource-transfer/run-source-tests.js | 101/101 | 最新冻结基线不是旧记录中的 105 项 |
| BattleDoorRuntimeTest.as | 已补旧标志=true 的旅程 | 本机未执行 CS6/FP20；58 passed / 0 failed 是本地验收目标，不是已获得证据 |
| .as BOM / git diff --check | 通过 | 静态一致性 |

资源过图 runner 在精确冻结树原样执行时先于门测试报 ComboExecution 端口缺失，保存了原始失败证据。本次仅让夹具提取真实 ComboExecution/ComboEligibility，并为后来新增的 WastelandRecruitService.noteAdvance 提取真实函数、注入“无招募书局”的 current 端口，保留原支付与转场断言。没有改生产技能、招募逻辑，也没有用假成功函数换取通过。旧“点击即可走门”断言替换为“旧标志和点击均不能走门，键盘仍可走门”。

Node 回归擦除 AS2 类型、保留被测函数及脚本文本，并用内存端口提供输入/世界。它验证分支与身份逻辑，不证明 AVM1 编译、Flash 的 Button 顶层命中、真实发包、库存写入或完整游戏旅程。

## 6. 复现与本地交接

仓库根运行：

    node tools/legacy-mouse-retirement/tests_as2.js --output as2-current.json
    node tools/legacy-mouse-retirement/tests_as2.js --ref 45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1 --output as2-baseline.json
    node tools/legacy-mouse-retirement/as2_frame_tests.js --output frame-current.json
    node tools/legacy-mouse-retirement/as2_frame_tests.js --baseline --output frame-baseline.json
    python tools/legacy-mouse-retirement/as2_frame_rules.py --verify-candidate --evidence frame-identity.json
    node tools/test-battle-door-input.js
    node tools/resource-transfer/run-source-tests.js resource-transfer.json
    python tools/legacy-mouse-retirement/as2_inventory.py

两条冻结反例命令预期返回非零。不能把它们作为候选失败，也不能修改冻结源来使反例变绿。

开发机先按统一交接清单生成并发布隔离候选的三份 asLoader 包，再发布精确受影响资产；具体 SWF 作者、导入边和顺序以本单发布闭包清单为准。不要只刷新主 SWF 而让独立库保持旧代码。

原生门回归：

    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-battle-door-runtime-tests.ps1

要求本轮真实 CS6 编译、0 errors / 0 warnings、真实加载 Resident/Shared 的 trace，以及 BattleDoorRuntimeTest 58 passed / 0 failed。禁止仅靠旧 TestLoader 或 marker 宣称成功。还须结合本单原生 Button fixture 与生产敌人/掉落交互验收，确认纯退役遮挡消失、混合有效行为和拾取业务保持正常。

本候选未执行原生验收、未发布正式运行库、未合并 main、未关闭 issue。
