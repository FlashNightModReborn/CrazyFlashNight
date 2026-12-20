# CFN-514｜受击框旋转作用域云端交付

**文档角色**：`CFN-514-HURTBOX-AUDIT-PRO-R0R5` 阶段 A 的裁决与证据摘要。
**最后核对代码基线**：commit `856469f4aa3fbb9f689bc39996c542921a0211ba`；tree `d8587cfc35ffca6c90c9c6a3208437afdb4c6764`。
**阶段 A 交付于 2026-12-20（Asia/Shanghai）。** 以下状态均为云端交付时的快照，当时原生实验为 `NOT_RUN`。后续修复、原生对照和维护者试玩结果见[本地验证](LOCAL_VALIDATION.md)。

## 1. 裁决

云端已实际读取冻结 Git 树中的 XFL、ZIP FLA、SWF、脚本与生成器/模板，完成离线审计器、正反控测试和隔离原生实验源码施工。
源稿与现役 `things5.swf` 都支持方舟兽王虎的同一条 A 类静态风险链：内部 man 反射与 area 的逐帧角度复制在外层 `[37,41)` 相交。
它是一个共用资产风险，当前单位目录映射到四个配置消费者；不能把四条配置算成四个独立资产缺陷。

此结果尚未证明 FP20 把 `diag(-1,1)` 解读成哪个 `_rotation/_xscale/_yscale` 三元组，也没有复现玩家平射穿身。
原生 B 必须同时区分：即时受击几何变化、AABB 缓存采样时序、攻击/Z/免疫/状态机制。
不能因数学分解等价就实施 Gemini 提议的全局角度补偿，不能批删合法被投同步，也不能预先认定缓存绝对无问题。

本轮生产碰撞资产、运行时碰撞代码、发布配置与 CI 均未改动。新增运行开销仅存在于显式生成的隔离实验副本。
候选工具可作为报告入口使用；当前全仓结论为 `INCONCLUSIVE`，覆盖缺口已逐条保留，不能升级成全仓“无缺陷”。

## 2. R0/R1：冻结身份、真实分母与覆盖

<!-- COVERAGE_START -->
| 层次 | 实际结果 |
|---|---:|
| 冻结 tracked tree | 126,152 条 |
| 主资产输入 | 91,089 / 91,089 真实字节读取；0 缺失、0 字节漂移 |
| 主资产细分 | XML 89,342；XFL 242；FLA 434；标准后缀 SWF 1,071 |
| ZIP FLA | 430 个可展开；45,256 个 XML 成员全部读到；4 个老格式明确 E |
| 主 XML 解析 | 134,064 个成功解析；525 个空 optional MobileSettings 显式排除 |
| 主运行时/生成器/模板 | 9,518 项全读；仅审计工具 swfscan.py 有授权构建差异 |
| 补扫剩余 tracked | 25,545 条全归类；7,593 项读到冻结字节；17,952 项按声明格式排除 |
| 补充源码 | 4,129 项可做有界文本审阅，含 1,222 C#、167 mjs/cjs/tsx/mts、11 Java；读取不等于完整语言语义证明 |
| 补充归档 | 56 个 ZIP/SWC，9,662 个归档成员已登记；嵌套/预算/格式/owner 未决保留 E |
| 全部 SWF 身份 | 1,082 个 tracked 容器 + 50 个归档成员 = 1,132；708 PARSED / 405 INCONCLUSIVE / 19 ERROR |
| 主源码候选 | 203：A 1 / B 5 / C 160 / D 37；294 个作用域区间 |
| 主编译实例候选 | 166：A 1 / B 9 / C 125 / D 31；256 个区间，优先级 A>D>B>C |
| 源/产物有限投影 | 6 个支持匹配、185 个未决；不是原生或发布新鲜度证明 |
| 覆盖未决记录 | 主报告 9,993；补扫 8,596；不是 18,589 个生产缺陷 |

主资产读字节 4,144,157,327；补扫另读 909,302,984 字节。原始分母、输入/产物/工具哈希见 `CLOUD_EVIDENCE.json`。
补扫未得出额外确定 A；旧编码和其他未解析语义使“无其他 A”仍未成立。
<!-- COVERAGE_END -->

枚举来自 `git ls-tree -rz <冻结SHA>`。资产文件逐项保存 Git blob、SHA-256、长度、读取状态、解析状态；
ZIP FLA 逐 XML 成员保存路径、CRC、长度与 SHA-256，未将 ZIP 内元件与另一个同名工程直接合并。
工作树与冻结 blob 的差异显式进入 gap；唯一预期的工具构建差异是本单对既有 `swfscan.py` 的共享解包接口提取。
资产与生产 AS2/生成器输入的原始字节核验单独记录，不能把“工具允许修改”解释成任意源漂移豁免。

完整原始资产清单、ZIP 成员清单、source records/units、SWF reports、动态路径、加载声明和 coverage gaps 位于证据包，
仓内只保存紧凑报告、候选登记及关键交叉核验，避免提交全量派生大文件。
报告不把除本合同后缀以外的图片、音频、字体等文件当作受击框语义已覆盖；排除分母单列。

### 非标准后缀与归档补扫

完整分母由主报告和 `hurtbox_supplement.py` 的独立报告共同组成；后者绑定主报告、输入 commit/tree 和工具哈希。
最后一次范围复核发现 ComicTool 下 11 个 `.bat` 实际为 CWS v8，共 16,609,496 字节，必须补入 SWF 清单。
其余 24 个 `.bat` 为真实包装脚本；flade 示例中的 MTASC 输出登记为工具示例生成链，没有执行它们。
补扫还覆盖剩余 C#/Java/mjs/cjs/tsx/mts 等代码后缀，以及 54 ZIP、2 SWC 的成员；历史源快照不能全当第三方包排除。
主清单以外的每个 tracked 路径都有读取/审阅/排除/未决状态，不用后缀关键词命中代替候选容器字节检查。

ComicTool 的 `things5.bat` 与现役库不同：SHA-256 为
`4a9ba38e4d1a88d43c9886d0a9fe19cf61a84c8da7dc086384226cd2613f244c`，19 个导出/1,314 action blocks/虎 sprite 2323；
现役为 21 个导出/1,654 action blocks/虎 sprite 561。不能因为同名就合并为同一个编译身份。
11 个别名容器的结构都能读取，但受限语义器遇到旧编码；FFDec 对其 things5 的导出虽进程 exit 0，仍有导出错误和超时，因此判为未决。
ComicTool 的消费者只有不可读源码的 EXE，同目录不能证明加载或停用；保留 E，不宣称该组没有额外 A。

### 不可解析与语义未决

- 非 ZIP 老 FLA 共四个，均为 `tools/flade_06a/examples/` 下的 car、mesh、tank、two boxes 示例；保留 E，未迁移原稿。
- 主 `.swf` 清单有六个解析错误：三个 AVM2 产物、两个旧格式字符解码缺口，以及 `flashswf/gk-1-s.swf` 这个扩展名与实际格式不符的文件。
  该文件只保存路径、长度与哈希，不向交付包复制其文本内容。
- 旧 XML 及 ZIP 成员的格式错误、不能绑定的 Include/导出/导入、复杂动态 AVM1 等均保留 E。
  空 `MobileSettings.xml` 有显式 optional-metadata 排除理由；不会把任意空 XML 算作成功解析。
- `PARSED` 只代表此工具支持的结构解析，不代表所有 AVM1 指令都能证明；`INCONCLUSIVE` 即使没有具体 error 行也不能被折算成 clean。
- 文件名含“备份”“原作”或“unused”不能单独证明停用。F 只接受有出处的历史/非加载证据；未闭合者保持 E/D 或身份未决。

### 现役声明加载关系

冻结源稿主文档外层 index 47 放置 `import/原版外部资源库`；其中 index 7 的 `import/arts/加载mc库-黑铁会` 指向 `things5.swf` 的 RS 导入锚点。
主文档 index 50 另放置 `things-new` 导入；编译产物的 ImportAssets/ExportAssets 与 source Include/PublishSettings 分别核对。
这是源/编译声明闭包，实际玩家包路径与加载成功仍为 `NOT_OBSERVED`。本地验收必须记录实际加载 SWF 的 SHA-256。

`documentIncluded=True` 可消歧同工程同名的存储副本；多个被 Include 的同名定义仍保守报未知。
没有 Include 证据时保留候选图的并集及 gap，不把“一个能解析”当作唯一真源。
现役唯一编辑源身份依据美术装配规范和项目自己的生成器说明，不从同名 SWF 倒推。

## 3. R2：高风险候选及合法反例

### 当前支持语义内唯一已证明 A：敌人-方舟兽王虎

| 证据 | 冻结事实 |
|---|---|
| 唯一编辑工程 | `flashswf/arts/things5/`，元件 `LIBRARY/敌人-方舟兽王虎.xml` |
| 源稿 area | 图层 4，外层 `[0,104)`；Symbol 48；`a=2.11715698242188,d=5.48651123046875` |
| 角度写入 | area 实例 `onClipEvent(enterFrame)`：`this._rotation = _parent.man._rotation` |
| 内部镜像 | man 的 Symbol 2300，外层 `[37,41)`；`a=-1,b=c=0,d=1,tx=88.6,ty=-170.1` |
| 原生帧换算 | 外层 `_currentframe` 38–41；不是内层放电帧 |
| 已发布 SWF | `flashswf/arts/things5.swf`；sprite 561；area depth 80/char 210；man depth 1/char 476 |
| 编译赋值证据 | 实际 ClipActionRecord 的 enterFrame 位和 `GetVariable/GetMember/SetMember` 操作数栈 |
| 独立交叉核验 | FFDec 21.1.1 的 AS2 与 P-code 导出；回执见 `FFDEC_CROSSCHECK.json` |

SWF SHA-256 为 `4a5d490cd2433d655d9fe3a36aefe6b0590c64356e2b3621c591a6167ef39601`。
FFDec 与轻量解析器相互核对的是具体实例、事件、区间与赋值，不是常量池字符串共现。
源/产物有限投影一致不等于发布新鲜度或完整行为等价；二者未知项分别保留。

| unit id | 配置 key | height | level |
|---|---|---:|---:|
| 79 | 诺亚.方舟兽王.兽形 | 185 | 1 |
| 161 | 诺亚.远古兽王 | 190 | 60 |
| 186 | 诺亚.亚种方舟兽王.兽形 | 160 | 60 |
| 187 | 诺亚.暴走方舟兽王.兽形 | 185 | 60 |

上表来自冻结 `data/units/units.json`。它是配置目录的消费者映射，尚未逐个生成实战观测。
外层体型缩放会进一步影响世界几何；不能把下面的本地框尺寸直接当作四个配置的世界坐标尺寸。

### 条件几何与动作层级

Symbol 48 → Symbol 22 的透明填充矩形为 x twips `[-250,250]`、y twips `[-468,32]`。
结合 area 实例矩阵，本地宽约 52.928925、高约 137.162781，y 为 `[-128.384363,+8.778418]`。
若原生仅复制到 180° 角度而没有对应镜像缩放，y 将变为 `[-8.778418,+128.384363]`，地面以上高度减少约 93.16%。
这是有前提的几何推导；当前 getter、实际 getRect、缓存与命中变化均没有原生证据。

内层 `Symbol 2300` 的 a0/a1/a2 标签从 index 1/50/99 开始；a1 的普通霹雷触发器在 `[77,92)`，
`动画完毕()` 在 index 49/92/184。a1 标签入口不是放电有效帧入口。
该父层 man 还管理刚体、狂暴、伤害类型与魔法属性的进入/退出清理；几何候选不得破坏这些行为。
源/产物都观察到部分 man 缺失区间，属于 D：原生只走实际合法状态，不强制跳进不存在的正常能力。

### C 与 B 的保留裁决

普通兽王 `things5.swf` sprite 857 的同步限于 `[95,104)` 被投区间，与近战镜像不相交。
它是关键负控。军阀将军、牛仔 boss、尸母、雪女等类似命中也必须依据各自区间判断，不能全库删同步。
兽王虎自身的 `[95,104)` 也具有被投标签，是否实际可达及是否确有姿态需求由本地确认。
犬类等常态同步但没有静态反射的候选归 B；非标准动作、tween、实例歧义或动态控制归 D。

`RISK_REGISTER.json` 逐候选保存 source/compiled 路径与哈希、linkage、区间/标签、矩阵、几何能力边界、加载声明、消费者和处理理由。
同工程同名身份不清时不会自动按名字合并；源候选数与编译 sprite 候选数不是同一个分母。

## 4. 独立反证：缓存采样是需要验证的竞争因素

`AABBCollider.updateFromUnitArea` 确实直接取 `unit.area.getRect(_root.gameworld)`，其同帧跳过逻辑已注释。
但这只证明调用发生时怎么读取，不能证明静止单位每帧都发生该调用。

| 真实路径 | 冻结代码所能证明的范围 |
|---|---|
| TargetCacheUpdater 收集 | faction/reconcile 版本变化时重新收集并刷新几何；常规 cache 更新主要重排既存 left/right |
| TargetCacheProvider interval=1 | 到期执行缓存更新，不等于每帧重读 getRect；默认 reconcile 间隔为 300 帧 |
| Mover.move2D / move25D / 挤出 | 对应移动分支刷新 AABB |
| 标准敌人状态改变 | gotoAndStop 本身没有显式刷新；动画完毕、fly、击飞倒地另有刷新 |
| UnitUpdateWheel | 现役 UpdateEventComponent 更新 AI/buff/shield，不能据 tick 注册推断几何刷新 |
| 子弹队列 | 先用排序边界和 Z 粗判，再读 target.aabbCollider；未在该消费点重新 getRect |

`TickManager` 与旧 `BulletColliderHandler` 虽有刷新代码，未闭合其当前实际调用者，不能作为每帧刷新已成立的证据。
frameUpdate 的 root onEnterFrame、frameEnd 的交替 load 事件、ClipAction 和实例替换的真实先后仍由 FP20 trace 决定。
E03 必须观察 cache window 之前的候选排除：只在 settleHit 之后采样，会漏掉已被错误索引框排除的目标。

area/AABB 还服务 AI、SortedUnitCache/空间索引、近战/光束/链式判定、战术目镜、体型抗性及部分交互。
简单增大框或移动注册点有更广的玩法影响。`shotReceipt.rounds` 仅说明生成弹数；
几何交集、MISS/NULL、actualHit、HP 变化和命中表现必须分别记录。
当前没有据此声明第二个独立生产缺陷，也没有新增全局刷新或碰撞纠错。

## 5. 生成器真源裁决

`tools/cf6-zombie-assets/build.py` 确实能生成 area 与被投同步，但其项目 README 明确旧整库 `--import-approved/--force` 不应覆盖后续手工工程。
当前 redraw/art-r6 只维护图形，Antigravity 原生 XFL 是编辑真源。两个现役男/女僵尸根元件的同步都限于 `[95,104)`，归 C。
本轮未找到该生成器与兽王虎 `things5` 源稿之间的身份关系；不能因为模板出现相同代码就把它认定为事故根因或重跑整库。
全仓扫描覆盖 tools 之外的生成代码与 `.as.txt/.template`，字符串模板和词法动态结果均标 REVIEW，未执行任何生成器。

补充 mjs/cjs 复核确认 `tools/lib/deep-zone-xfl.cjs` 与 deep-zone-route/s06/sector24 的 build 入口确实生成 XFL，
animate-kit 的 build-runner 拼接真实 JSFL 入口；这些已补入源码分母。
深区升降梯的机械钳镜像、背景 flight 的旋转属于合法视觉路径，不是单位 area/man 的确定缺陷。
11 个 Java 导出器会在 FFDec 内存调整显示并输出 PNG/SVG/TSV/WAV，但没有保存碰撞 SWF/XFL；它们不能充当原生矩阵 oracle。
TSX 作者工具可能经 API 或 CEP/JSFL 转发编辑操作，未将其全部归为只读展示。

## 6. R3/R4：施工、验证与净收益

工具依次为 `hurtbox_source.py`、`hurtbox_swf.py`、`hurtbox_closure.py`、`hurtbox_audit.py`、`hurtbox_review.py`，
共用既有 swfscan 解包/位读取/AVM1 容器与 camera tokenizer/ZIP 兼容逻辑。
没有建立第二套通用反编译器。重要候选用 FFDec 独立确认；复杂动态分支留未知。

原生入口在 `tools/swf-audit/hurtbox_native/`。E01/E02 已实际生成隔离 XFL 和真实生产 AABBCollider 调用；
E03 已施工可生成的观测副本/适配器，明确为 `NOT_INTEGRATED_NOT_RUN`。
Linux 已验证生成器、依赖/输入身份、采集器、解析器及失败路径；未执行 PowerShell、CS6、FP20 或实战。
原生接手命令、最小编译批次和条件修复只由 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md) 拥有。

<!-- VALIDATION_START -->
- 全套实际自动化：**182/182 PASS**，最后一轮 4.783 秒，包含原有 camera 门、源码/SWF/闭包/报告、补扫及原生工具测试。
- 主全仓 CLI：exit **2 / INCONCLUSIVE**；补扫 CLI：exit **2 / INCONCLUSIVE**。这些是预期覆盖状态，不包装成 clean。
- source/SWF 风险汇总 CLI：exit **0**，203 条候选已生成，并保留所有未知项。
- E01/E02 `prepare --check` 与 E03 overlay `prepare --check`：实际通过；分别生成 60 与 10 个文件，未生成 SWF。
- E01/E02 manifest 绑定 2,228 个输入；E03 8 个独立窗口，生产输入 dirty 列表为空。
- 三份 AS2 探针与 PowerShell runner 均恰有一个 UTF-8 BOM。原生编译、FP20、E03 消费者接入均未执行。
- 文档门与 staged diff 校验结果另录入 `CLOUD_EVIDENCE.json`，不能等同原生通过。
<!-- VALIDATION_END -->

测试包含兽王虎正控、合法被投负控、同文件共现反控、frame/sibling/anonymous scope、覆盖写/条件赋值、
负 det/退化/非均匀矩阵、跨层/空帧/tween、ZIP/XFL 等价、SWF Move/Replace/ClipAction、损坏/缺失/身份漂移和原生证据缺失。
独立审阅确实找出并修复了 enterFrame flag、prefix overwrite、匿名 clip 作用域、无效帧静默跳过、
编译端 D 投影误等价、MoveTo 非绘制坐标、模板分母遗漏和 E03 观测身份等问题；这些均有针对性回归。
合成 SWF/trace 只验证工具，不算原生游戏证据。

### P1：本轮不接阻断 CI

全仓历史身份未决和复杂动态仍多，直接用退出 2 阻断发行会产生明显噪声，因此不修改 workflow/发布门。
可先在资产变更评审手动运行 targeted 报告，再对受影响 source+product 的闭包运行全量或定向验证。
后续低噪声门可借 camera_write_gate：固定已审 baseline 的 A 指纹，仅提示新增 A；新增 E 另报覆盖退化，历史 E/D 不直接算新故障。
该策略尚未上线；不能把本轮报告的历史 E 静默豁免成未来 clean。关联建议仅挂 #24 美术资产管线、#28 工具链，无新 Epic。

## 7. R5：阶段状态与关闭条件

| 阶段 | 状态 | 剩余边界 |
|---|---|---|
| A 云端普查、工具、测试与交付 | 完成可执行离线工作；审计结果含明确未决 | 原生结论不在 A 中代签 |
| B 开发机证伪与条件修复 | 待原生执行 | E01/E02 实测、E03 基线/候选、唯一真源 CS6 定点编辑 |
| C 原生发布与实战验收 | 待 B 命中条件后执行 | 正确独立库发布、Compiler 0/0、新产物哈希、实际入口及合法反例 |

候选分支使用 `codex/cfn-514-hurtbox-audit-pro-r0r5`，Draft PR 仅 `Refs #514`，不合并 main。
Issue 维持 Open；A 完成后移除 linux-dev、改为 flash-required，不贴 runtime-release。
最终关闭须由本地给出事故几何/命中证据、条件修复、正确 SWF 发布、平射恢复、合法姿态与其他受击路径无回归，
并明确哪些普查未决已处理或被接受。云端交付不能替代这些凭证。

## 证据入口

- [原始工作单](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/514#issuecomment-7884304250)
- [离线工具说明](../../../tools/swf-audit/README.md)
- [原生实验说明](../../../tools/swf-audit/hurtbox_native/README.md)
- [CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json)：身份、分母、运行回执与完整包索引。
- [RISK_REGISTER.json](RISK_REGISTER.json)：候选、有限源/产物投影、条件处置。
- [FFDEC_CROSSCHECK.json](FFDEC_CROSSCHECK.json)：真实 SWF 的独立 AS2/P-code 交叉核验。
