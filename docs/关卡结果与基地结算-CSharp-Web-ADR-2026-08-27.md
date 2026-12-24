# 关卡结果与基地结算 C# / Web 分层 ADR

**文档角色**：关卡结束、玩家死亡复活、返回基地与关卡奖励领取的跨 AS2 / C# / Web canonical 深文档。
**状态**：2026-08-29 增量修复 `IMPLEMENTED / AUTOMATED_GATES_PASSED / HUMAN_ACCEPTANCE_PASSED / promoted`
**2026-08-30 测试反馈修复状态**：`IMPLEMENTED / promoted / HUMAN_ACCEPTANCE_PASSED`（#72 现场复验于 2026-09-19 收口；原始焦点事故的根因边界仍由焦点专项单独维护）
**决策日期**：2026-08-27
**既有发布基线**：2026-08-27 A3 正式列车保留为历史基线；下述 2026-08-29 增量现已由独立 release source、双 signer / 双 faultDomain、原子 promotion、部署推送与远端 Audit 取代其“未部署”状态。两轮部署后的正式入口证据都没有重跑关卡业务，因此均不称本功能业务 `standard_entry_verified`。

## 0H. 2026-12-23 普通胜利返回与任务交付分离（#555 源码候选）

当前 Host 源码候选由 [关卡中枢 ADR R7/R8](关卡中枢-作战态势与关卡决策-ADR-2026-12-10.md#r7-关卡决策迁移与内嵌-3-行分页交付修订右侧状态槽归属)定义交互：普通胜利标题保持“关卡已突破”，固定主按钮“结算并返回”发送 `return_base`；符合热键资格时 Enter 仅执行此动作。任务候选向下展开为三行分页，每行独立“前往交付”按精确 `runId/revision/choicesToken/choiceId` 发送 `confirm_return`，不默认选首项、不先选后确认。两条路线均复用既有一次结算，任务仍由到达后的玩家与 NPC 对话完成。

被动 loading、error、ready 空表／多项及旧版仅选择入口不改变普通返回的意图和命中框。空表不占底栏，非空列表、读取失败时允许刷新。副文案不从选择能力推断剧情落点。确认在途、送达未知与明确失败的恢复沿用现役身份和只读查询规则。旧右栏兼容关卡入口同步使用“前往交付／结算并返回”，日常交付保留原机制。Web 战报里的“完成结算”仍是结束报告的原动作，不改名、不改变关闭权威。§0E 下述默认选择、下拉栏确认及首次人验记录只描述当时实现，不能覆盖这条当前候选规则。

另窄修 Host 对已暂存后失败的接收：`stashed` 必须零剩余、非 active 结局、无复活／交付权限，允许生产可达的 `transition_failed`、`return_base_failed`，以及保存未知经显式 resolve 后仍保留的 `save_failed`。仅后者接受生产端可能短暂投影的 `reviving`；不接受 `settlement_prepare_failed + stashed`，不放宽其它结算终态。复活中不提供返回动作。其余失败只呈现“重试返回”，启用资格仍由 `canReturnBase` 决定；正常暂存继续隐藏。没有把 stashed 改回 prepared，也没有重新创建奖励。

云端阶段交付 C#、测试和[受理边界诊断](reports/CFN-555/return-acceptance-diagnosis.md)。本机在两个入口复现了未受理仍保留交付地点的情况。现将 fresh 计划沿同步调用传给 `beginReturnAttempt`，越过受理门后才安装。受理前拒绝时，原处保持不变，内嵌入口重发可操作版本。已受理失败保留计划和冻结结算，未知结果继续按原事务核对。未完成的返回失败不能借外部保存核对解除复活互斥。新证据与本机待验见 [#555 交接](reports/CFN-555/README.md)；本节不继承下述历史 `HUMAN_ACCEPTANCE_PASSED` 或 `promoted` 资格。

## 0G. 2026-10-14 本关收支与共享物品注释（已正式部署）

结算左栏只承载关卡概况、击杀与友军记录；物资获得及消耗移入右栏。右栏顶部固定展示金币、K 点各自的获得与支出，以及不含两种货币的获得／消耗物资种类数；下方“所得／消耗／材料存量”分别显示明细，切页不移动左栏战报。所得保留战斗拾取、关卡奖励及其它来源标记；已暂存奖励不复制为第二份流水，也不重新领取。历史待领取奖励保留原权威网格与领取能力。摘要只投影冻结的 committed itemFlows；旧版 totalItemGains/totalItemLosses 仍为原协议汇总，不改写持久化版本或 fingerprint。存在 omittedItemFlowTypes 时明确标注“仅统计已展开明细”，不把缺失货币记录当作精确零值。大额货币可省略显示，但共享注释和 accessible name 保留完整整数。

物资流水与材料存量使用共享 PanelTooltip 的 pointer/focus 检视；新只读 `reportTooltip → lootReportTooltip` 要求 exact loot identity、当前 authorityRevision 与封闭 reference。flow 引用只能是绑定战报中的非货币 index；material 引用必须在现役材料目录。AS2 复用 `_root.Web物品注释HTML`，Host 沿用 TooltipDocumentSanitizer 透传有效 COMMON document，并在 document 缺失或无效时保留原 HTML fallback。响应物品身份须匹配请求；该入口不读取当前库存槽位，不授予领取、装备、持久化或其它写能力。装备流水说明为物品基础资料，历史强化和配件仍以物品页的真实实例为准。金币、K 点与战斗记录说明仅消费冻结数据，不发物品查询。所有敌人卡片补共享注释；固定敌人可通过头像悬停或键盘聚焦查看名称、精英标记和击杀次数，人形／友军保留原冻结配置详情。

本轮验证入口：`launcher/web/modules/loot/dev/test-loot-state.js`、`launcher/web/modules/loot/dev/run-harness.js --capture-settlement`、`launcher/tests/run_tests.ps1`、`scripts/run-map-loot-tests.ps1` 与工作台／跨层合同门。Loot Node 104/104、1024×576 浏览器夹具 147/147、lazy-cancel 6/6、canonical Host 7216 passed / 27 skipped、真实 AVM1 1130/1130 与 asLoader fresh Compiler 0/0 均通过。源码 `e6bfcc0d7b` 与 source tag `runtime-build-v2/20261014-stage-settlement-income-v2` 已经本地 X509 / GitHub hosted 双 signer、双故障域一致性核对、production policy 47/47 和唯一 promotion writer 正式部署；部署提交 `888a15fb05` 已推送，远端 Runtime native audit 明确给出 `state=promoted / deploymentChanged=true`，AS2 产物归属检查确认 708 个 loader 类及完整闭包通过。具体身份、回执及审计链接见[本轮发布记录](evidence/stage-settlement-income-release-2026-10-14.json)。标准入口已核对启动页、Flash 预热握手及正常关窗，未进入玩家槽位；`saves/` 102 个文件中仅启动版本标记的时间戳更新，其余 101 个文件字节一致。本功能实际关卡结算与保存重启仍待单独复验，不由发布或启动事实代签。

## 0F. 2026-10-09 友军损失与人形个体战报（待人工验收）

本增量原版已完成专项验证和正式部署，身份及发布证据见本节末尾；真人业务验收仍待完成。2026-10-10 的固定友军显示归并为后续 Web 修订，单独验证，不沿用原版列车的业务或视觉结论。

本修订专项门：Loot Node 99/99、1024×576 浏览器 131/131、lazy-cancel 6/6、工作台 ratchet 68/68、文档治理通过。浏览器新增用例覆盖 14 个固定友军＋2 个相同配置人形、三种状态分别合并、主角独立、重复倒地、只读详情、方块几何与关闭清理；组内姓名、等级和倒地次数完全相同的说明再次按数量归并，避免悬浮详情重复铺行。与远端主线 `b5d7592b66db7e17314f6c4edc88c590c93a0f0c` 整合后，全站严格 UI 审计的 4 项军械库样式问题及 CSS facade 的军械库 import 登记缺项在未修改父版本同样存在，本修订不改这些输入、不增加问题；不得写成整合树全站检查通过。本机旧基线的 0 error / 0 warning 与 CSS 闭包通过仅为先前基线证据。这些为生产页面脚本与 CSS 的夹具证据，待真人关卡结算复验；本修订不改 AS2、Native 或已部署 runtime 字节。

**2026-10-10 友军显示归并**：Web 仅将固定外观、同兵种、同头像、同精英标记且同最终状态的友军合并展示；紧凑模式保留 48×48 方块，以“亡 ×N／撤 ×N／复 ×N”呈现状态与单位数。可换装人形和主角始终独立，姓名、外观及装备完全相同也不合并；序号只用于独立记录。完整与紧凑模式共享同一投影，展开或共享悬浮注释可查组内每个单位原有的姓名、等级和倒地次数；×N 表示单位数，倒地次数另行累加。冻结的逐单位 allies、损失总计、主角倒地总计、未展开个数、战报版本及 fingerprint 均不改写；同一类型的阵亡、撤退与复活分组，战斗中的实时倒地播报仍按实例和生命期独立。

新生成的冻结战报独立升级为 `report.v=2`；stage outcome、loot admission、持久化 store/pending 仍保留各自的 v1 协议。旧 v1 pending 战报原版本恢复，不改其 fingerprint，也不把未记录的友军损失解释为零。AS2 存档解码和 admission 共用同一 v1/v2 规范化入口；Host、SceneTransition 和 Web 严格接受对应版本的封闭字段。AMF0 空对象修复仅对 v2 的新增 `allies` 扩展，非空对象及未知版本继续拒绝。

`UnitBattleRecord` 在单位初始化分配普通数据实例标识，每条生命独立 down/kill guard。近战 death、kill 状态切换前、模板死亡检测及九命猫妖直接恢复 HP 均闭合同一生命期；保留原 DeathEvent 的清理订阅。enemyKilled 在回调时检查当前 PLAYER 阵营，所以中立单位被我方击杀可计入，第三方互杀不计入。当前 PLAYER 的佣兵、战宠、剧情友军均可记录，不用 mercenary 名单或初始阵营筛选友军死亡。

友军首次倒地立刻发布 `loot v1 / loss / casualty / source=ally_casualty`，priority 4、Guaranteed、Immediate，优先于 Boss，且不等待 400ms 最低可见时间。operationId 与 itemKey 均为实例＋生命标识，重入不重复播报，同名单位不合并。头像仍按同一外观元组缓存复用。该消息是战斗事实，不进入资产 receipt，也不增加物资消耗。主角倒地由 `heroDowns` 单独计数；`totalAllyDowns` 与 `totalAllyLosses` 不包含主角。结算按单位列出 `dead / retreated / revived`（阵亡／撤退／已复活）；复活移除当前损失，再次倒地增加次数但最终只算一个单位。冻结时仍处于死亡且未复活的单位列为阵亡；返回冻结后不接收生命期回流。每个单位的姓名、等级、精英、外观及装备/武器文本分别来自首次倒地或首次击杀时快照，后续生命不改写首次配置；展开操作只读，不发 inventory 命令。

可换装的人形（`hasDressup===true` 或主角模板，且类型未声明固定外观）在结算按 unitId 独立保留；相同兵种、姓名、外观和装备也不合并。敌人属性可用 `battleRecordAppearance=fixed` 明确固定外观，优先于装备能力标记；终结者 T800、二足型机器人和 Codex 黑仔使用固定头像、按类型 ×N 聚合，保留原装备数值与武器初始化。该声明同时用于新生成的击杀播报、友军倒地播报及战报，不重写已冻结或持久化的旧记录；字段合同见 [数据规范](../agentsDoc/data-schemas.md#敌人战报外观)。同一人形实例复活后被再次击杀，保留一个实例记录及其击杀次数。v2 kill 在原六字段上增加 `individual / unitId / level / loadout`；友军记录使用 `unitId / key / displayName / iconName / doll / eliteLevel / level / loadout / status / downs / isHero`。loadout 为十一固定字符串槽：head/body/leg/hand/foot/neck/primary/secondary1/secondary2/melee/grenade；每槽最多 128 字符，等级 0–9999。

详情上限为固定怪 96 类、人形 128 个、友军 64 个；`omittedKillTypes / omittedIndividualKills / omittedAllies` 分别显示未展开类型、未展开的人形击杀次数和未展开的友军个数。总击杀、倒地与最终损失在上限外仍准确；未展开友军的复活也可扣回最终损失。界面不因溢出把人形重新聚合，完整/紧凑密度沿用同一左栏纵向滚屏，紧凑模式所有单位保留原 48×48 方块体型，以记录序号、击杀次数、亡/撤/复及主角角标呈现差异，图例解释状态；悬停或键盘聚焦通过共享 PanelTooltip 只读展示姓名、等级及冻结配置，完整模式保留可展开记录。

自动门：合并主线后 map/loot focused 1031 项（StageRunSession 830、Loot 189、Planner 12；另有 BoxInteraction 53 项），Host 全量 6911 passed / 19 既有 skipped；播报区分修订的 battle/loot focused 469 项，Loot Node 93 项，1024×576 浏览器 123 项＋lazy-cancel 6 项。最终 asLoader 经 CS6 新鲜编译器 0/0、SWF 刷新、单一类归属、生成闭包与函数体门。正式 CAS 的生产 Native renderer 75 项及 16 项旧／新数量字样逐像素核对通过，最新实际窗口 / WebView2 61 项和屏幕像素核对全部通过，含紧凑方块与键盘注释。此前前台焦点阻挡的失败样本保留，未放宽前台准入门。CAS 不保留开发构建 metadata，隔离实窗驱动只将报告身份的读取改为实际 manifest，61 项断言及生产程序集均保持原样；适配源与来源哈希随验收包归档。fixture 不代签真人 PVE、标准入口业务旅程或真实存档重启。


**2026-10-10 正式发布**：维护者明确授权先完成发布列车。冻结源码 `99fc18a7c865160ff270ff36fda1d0dcb411c46a`、不可变标签 `runtime-build-v2/20261010-battle-records-feed-v1`；本地 X509 与 [GitHub hosted OIDC 构建 38001331100](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/38001331100) 对 identity `F852BCCE1DFC56A24C2E0AD69657118AC8EFF052197793928663192A92404411`、closure `0683F820F20328E45C8BC3B10DA19C027BF709ACF8EAF4A84472E45F7AEFCBA3` 达成双 signer / 双 faultDomain 共识，production policy 47/47。唯一 writer 已原子部署，安装入口 `--verify-only` exit 0；正式 Core SHA-256 `26562A5F00EE9D8F75071F120A35E2B7ECF497C423B1FB688896EC97A38B2A08`。发布供应链成立，真人战斗、视觉与旧／新结算保存重启验收仍为 `PENDING`。完整发布身份和部署推送审计回执见 [runtime 发布记录](runtime-build-reproducibility.md#battle-records-release-20261010)。

人工验收：同名人形逐个展开配置；友军倒地→复活→再次倒地→撤退；战宠/剧情友军与中立单位；紧凑/完整布局、长名和滚动；确认 loss 播报立即出现且不重复。至少一轮由正式生产战斗链返回结算，核对主角倒地不算友军损失，并读回一份旧 v1 pending 结算。

## 0E. 2026-09-11 明确任务选择、单次返回与到达确认（隔离候选）

**正式发布收尾**：本节隔离候选现已完成双故障域共识、40/40 发布检查与原子部署，部署提交为 `70220aecee920299347226e9509809ca2d2681e4`。当前状态 `HUMAN_ACCEPTANCE_PASSED / promoted`；后文候选／未部署描述属于历史时点。正式程序与验收候选字节一致，部署后的业务旅程未重复执行。完整发布身份与证明见 [runtime 发布记录](runtime-build-reproducibility.md#2026-09-11-当前正式发布任务交付选择单次返回与走门保护)。

**人类验收收尾（2026-09-11 17:28 后）**：维护者确认其余有效验收项均完成，并授权在日志无新阻断时获取云端共识、构建部署和推送。本节下文的“待复验／待授权”保留为施工历史，当前功能状态为 `HUMAN_ACCEPTANCE_PASSED`；原 E3“彩蛋出发 AVP”和 E4“聚落公开页跳转”仍属撤销用例，不计通过。人验绑定此前隔离 Host 候选（build identity `131494231355E58835F4B60370D229227C22AFC6A87239997CC7F2B9E103D22A`、Core DLL `AAE282C8900163AE2926D105B4828332005569A0D6EDE7D92211289BCBC66F65`）与最终 asLoader SHA-256 `B99EE848E6E396439C7F6AA38FFB229914577D20CA8FDCA78D0D2B3568967D67`。正式发布身份、双构建证明与部署结果统一记入 [runtime 发布记录](runtime-build-reproducibility.md)，候选人验不自动成为部署后的业务 `standard_entry_verified`。

本机冻结日志覆盖 17:07—17:28 的最后验收窗口：返回基地房顶、基地一层及医务室均有 fresh 到达确认；奖励领取、装备候选读取／换装及多次存盘有成功回包，最终 17:27:18 存档的 `stage.settlement.13` 为 claimed、无 pending，rewardInbox 无剩余批次或活跃领取根；17:28:29 Flash 正常退出 code 0，未重现走门后世界丢失或 `map_facts_stale`。未发现新的资产或转场阻断。仍保留三类非阻断观察：两次奖励窗关闭超过 250ms 的重试阈值后均正常关闭并归还焦点；两次读档恢复窗因 Web 尚未显示被拒绝，恢复信号均发送成功，之后显式续领成功；一次 `stage_outcome_rejected reason=invalid_message` 的完整消息被日志脱敏，不能据此唯一归因，后续状态和返回继续正常。发布不据此声称启动时自动弹窗或所有瞬态告警已根治。原始日志与验收存档仅保存在本机证据目录，不进入 Git。

发布准备补齐现有源码对应的派生记录：任务目录修正全属性抗性药剂的图标，修复字典纳入上游已有的八种抗性药剂，材料字典仅更新输入摘要。商店头像按原倍率 `--supersample 1` 重建，34 张 PNG 与 runtime manifest 逐字节不变；上游彩蛋场景名字修复使 heeho 的具体链变成 `465→270→268`，原始中性帧与成品 SHA 均不变，严格门按此次实际提取链更新，provenance/receipt 由原生成器产出。新增 profiles 的生成器、配方与 manifest 固定 LF。Launcher canonical 全量回归为 4,931 passed、3 既有 opt-in skipped；最终返回 suite 119 项由正常 runner 通过。较早奖励回归的 807 项是在 runner 超时后同一 run 的 fresh terminal 中完成，保留迟到完成边界，不写成正常 runner 通过。

**结算后走门黑屏回归（2026-09-11）**：奖励恢复档在“僵尸逆袭”结算回基地、领取完成后，走进佣兵酒吧时出现世界全黑、地图/任务 `map_facts_stale`、装备无法打开及暂停/保存按钮不更新。现场最后一次保存仍成功，结算 9 为 claimed、无 pending；不能把无按钮反馈等同于存盘失败。根因是共享淡出元件遗留已消费的返回 token，而基地双开门等旧动画只写目标帧并直接播放淡出，绕过新接口；原时间线先清世界，再由跳图守卫拒绝过期 token。基地七种门元件及营地门动画共用这条路径，不限酒吧。

`StageReturnFlow` 现在只在确认到达时释放属于本轮的淡出 token；过期 token 的跳图拒绝规则保留。`SceneTransitionGuard` 在普通开门前登记无返回 token 的新转场并占用淡出；普通场景门和 Web 选关不可用时的旧门分支均接入。清场前使用同一只读准入检查，实际跳图时才标记 loading；拒绝时停到“空”帧并保留世界。战利品收束阻塞产生的延迟清场同时绑定普通对象世界身份、目标帧、token、淡出帧及请求对象，旧回调不得清理同路径重建的新世界或续播另一轮淡出。

此项修复只刷新 asLoader，不改门资产、主 SWF、Host 或存档格式。返回 focused suite 扩为 119 项，覆盖结算回基地后进出酒吧、普通门繁忙保护、无效 token 清场前拒绝以及真实 MovieClip 同路径替换下的旧清场失效；工程验证不代替实际门动画、装备/暂停/保存反馈的人验。恢复档固定使用“基地车库 → 堕落城区域 → 革命军哨所”：数据配置的四件护甲均为概率分母 1、数量上限 1，按现有奖励算法各得一件；以正常背包操作留一个空格，继续 R1–R5，不再要求玩家随机寻找不合堆的战利品。未提交、未推送、未正式部署。

**日常交付共享升级与人验回执（2026-09-11）**：维护者确认原生菜单交互有效，U5 返回原处正常，U6 通过在幸存老兵处新接副本任务模拟并确认正确返回，U7 同地点导航正常。维护者随后明确确认 U3 测试通过（单次返回后自动打开战利品），可继续第二个彩蛋验收档；U4 没有单独报告，不据此外推整轮验收。普通“任务已达成 · 可交付”状态栏现复用同一头像、任务/地点下拉栏和“前往交付”按钮；异构视觉评审后的调整将原感叹号及黄色“可交付”放在所选任务第二行的地点之后，保留状态所需宽度并对长地点省略，右侧保留“前往交付”；两种入口统一左边缘、40px 行高与字级，按实际动作数量分配选择栏宽度（日常 176px、结算 124px，均为 1024×576 逻辑坐标），不再预留独立 64px 状态格。内部控件只保留细框，主动作略强调、返回动作次级；只在有可交付且可导航的任务时显示，默认实际当前区域优先，其余按队列顺序。改选不跳转、不交任务；确认后正常到 NPC 对话交付。同场景事实刷新保留仍有效的手动选择，换场景或换档恢复新区域默认；到当前地点继续沿用零淡出的导航处理。

**彩蛋人验与用例勘误（2026-09-11）**：维护者确认 E1 多任务选址、主动选文天返回彩蛋及 E2 到达后交付可行。AVP 的真实入口在基地大厅幸存老兵处（任务文本 `$SIDE_DESCRIPTION_1000003` 明示），彩蛋是文天交付点；默认本地区域必须按实际基地出发计算。原 E3“从彩蛋进入 AVP 再普通返回彩蛋”前提不成立，作为无效用例撤销，不判产品失败或成功，也不要求重跑；普通返回基地只能作顺带观察，非基地出发返回已有 U5 人验。接续 E4 与奖励恢复档；不据 E1/E2 代签其他项目或正式部署。截图中的文天首字占位对应 `profiles/文天.png` 缺失，登记到批量小头像补齐项；已有对话立绘可作为文天派生源，不能把原始立绘存在当作小头像已完成。

**彩蛋隔离纠正与小头像补齐（2026-09-11）**：维护者明确彩蛋系列场景不可通过普通地图跳转。对比本地 `main`/上游基线 `1b62dadfd0c88d32fdbe1c7324a3875bf40c15ef`，`outskirts/聚落` 是本轮未提交修复新增的公开页，并非上游彩蛋场景名字修复（`289ad11af2`）引入。现撤掉该页及营地/彩蛋公开热点，保留场景和 NPC 驻点登记供交付及到达确认使用。原 E4“通过聚落页进入”与产品设定冲突，撤销原用例，接续奖励恢复档；E1/E2 既有人验记录保留，本次权限调整后的真机回归另记。

公开 `navigate` 继续只接受可见且可用的地图热点。没有公开热点的登记场景，仅在 finish 端点已解析、地点进入条件通过、任务 active 且 deliverable 时提供交付路线；get/未完成任务不能借此开放入口。明确 `stage_return` / `task_delivery` 用已重验的 taskId/npcId/placementId/locationId 直接生成场景计划，前者只准当前胜利返回阶段，后者仍受日常生命周期阻断。任务页的明确 `task_finish` 在无公开热点时同样核对 active+deliverable；不将空热点变成公开地点入口，AS2 使用既有 bootstrap frame 验证与场景导航，无协议字段新增。

小头像已用 [共享补齐工具](../tools/npc-profiles/README.md) 派生 15 张、保留原 66 张字节；正式任务目录的 53 个交付 NPC 名称、地图登记的 74 个 NPC 名称静态缺图/空图均为 0。文天/神秘男人映射有原对话 Char 依据；heeho 君复用既有商店肖像；室友采用现有男女头像组合表示动态角色；排骨/机哥/阿波保留已有 44×44 地图源的分辨率限制。裁图、来源 SHA、逐文件 manifest、重建字节比较与体积检查由工具记录。实际 24/28px 预览已检查，人物审美和私有地点返回的真机体验仍待维护者复核；没有提交推送或正式部署。

候选由只读 `TaskDestinationOptions` 统一生成，分别检查日常 `navigable` 和胜利返回 `returnNavigable`。`TaskDeliverySelection` 绑定任务数组、独立场景身份、sceneEpoch、地图会话、当前位置和选项 token；接受确认后冻结精确 taskId/npcId/placementId/locationId，`MapDomainTask` 在非战斗且无导航阻断的 fresh 事实下重新核对 active+deliverable 和该驻点，AS2 在执行前再次拒绝旧场景/换档/失去完成条件/暂停的请求。日常路径不进入关卡结算事务，不触及待领奖励或存档格式。Native 的选项解析和绘制两端共享；胜利/待领状态仍占有原结算槽，日常投影不能抢走已展开的结算菜单。忙碌状态与控件间隙不回退为旧整栏 Web 点击。

日常协议为 socket-only `task_delivery:{payload:{v:1,scope,options:{status,token,choices}}}`，行结构沿用上述 v4 返回选项，status 只接受 none/ready/confirming。Host 的 `taskDeliverySync v:1` 用于首次显示与重连，`taskDeliveryAction v:1` 严格携 `intent:navigate|refresh`、`choicesToken`、`choiceId`；refresh 的 choiceId 为空。MapDomain v2 增加精确 `task_delivery` 意图，不改变旧 `task_finish` 的未完成任务前往语义。收到新协议后日常栏不再按旧 tdh 首项跳转；历史 Host 仍可用旧路径。此扩展需配套 Host 候选与 asLoader，实际游戏中的新日常入口短复验仍待完成，未提交推送或正式部署。

**下拉栏首轮复验后的增量**：维护者确认“继续领取”可以领到旧待领奖励，该回执只记为手动恢复通过，自动弹出与新一轮单次返回后结算仍待复验。下拉栏点击后瞬间收回已在真实 HWND 消息链复现：鼠标移入 → Down → Up/Click 打开列表 → WinForms 释放 capture → HUD 派发 Leave，旧实现把最后一步误作关闭。修复使 Leave 只清理悬停；选择、再次点击下拉栏、显式取消、转场/选项失效继续关闭。同一 run 与选项 token 的状态刷新保留展开及页码，但仍作废刷新前按下的旧手势。新增回归经实际窗口的移入、点击、capture 释放、列表改选和确认整条链验证；只直调 widget 的 Down/Up/Click 不能覆盖此边界。该闪退修复当时只更新 Host 候选；菜单现已获人类确认有效，正式部署仍待授权。当前共享扩展须另配套 asLoader。

**最后核对代码基线**：本地 `main` 的 commit `1b62dadfd0c88d32fdbe1c7324a3875bf40c15ef` 加本轮未提交修改；不是正式发布身份。维护者已授权将隔离候选整合到主工作区，仍要求人类验收复查通过后再提交、推送和部署。本节定义候选行为；此前“领奖后自动导航”的描述只保留为历史记录。

本次整合保留上游彩蛋地图名字元件与配套 SWF，解决相邻 Include 的合并冲突后刷新 18 个驻点的来源摘要及 SWF 哈希；原 NPC 脚本与锁条件一致。主 XFL 四个导入占位元件的缺失/未声明字体改为已有字体名，保持实际素材的 Import 链；标准主文件发布在 13 秒内完成，Compiler 0/0。字体处理边界见 [CS6 编译说明](../scripts/FlashCS6自动化编译.md#打开文档时弹出缺失字体)。

旧问题由两条链叠加造成：关卡先按返回帧回到某个场景；结算终态又根据任务队列首个可交付项导航。任务队列顺序、地图未登记 NPC 和关卡 StartFrame 都可能把玩家带去基地。修复不以“所有可达地图都必有任务”为前提：物理场景、可选关卡、任务端点、剧情可达性分别核对。

2026-09-11 首轮人验后，维护者确认将交付选择收回原生结算栏：有可交付任务时显示“目的地下拉栏 / 完成结算 / 返回原处”；无可交付任务时只保留原返回按钮，不显示空下拉栏。默认按出战前真实地点优先、其余任务队列顺序排列，同地点也保持任务队列顺序。这里的地点是 `StageReturnFlow` 捕获的实际场景，经 `locationByFrame` 映射到地点 ID；选关页的“基地车库”等共享分组不代表当前位置。下拉栏收起时以 24px 方形头像配两行真实任务名与地点，任务名 11px、地点/状态 10px；展开行以 28px 头像配任务名、完整地点和交付人，使用细分隔线与当前选中勾记，超过五项可翻页。只有实际显示交付选择器时，状态槽从 32px 加高到 40px；RightHudLayout 的绘制、合成边界、命中与下方地图位置共同使用该高度，其他提示/无任务返回/交易状态仍沿用 32px。头像直接复用任务面板的 `flashswf/portraits/profiles/<NPC 名>.png`，不从立绘重新裁切、不按商店名猜 NPC 身份；缺图保留首字占位与文本，头像不承载导航权限。Native 按精确文件名读取并缓存最多 128 张 128px 缩略图，拒绝路径字符，随 widget 销毁释放。合成跳转的 28px 方形按钮仅作为尺寸参考，它的 ShopPortraits 是另一套按 shopId 解析的商店素材，不能冒充全 NPC 覆盖。首次默认值可直接确认；手动改选仅作用于本轮，不发命令、不导航，也不写存档。

`StageReturnOptions` 绑定本轮 run 对象、gameworld 的普通对象身份和选项 token。完成任务且 `returnNavigable` 的端点才进入下拉栏；显示和选择均不会调用 FinishTask 或发放任务/成就奖励。通关后继续拾取任务物品时，随已确认地图投影更新列表；数据未变化不重置选项，本轮仍存在的手动选择保留。点击“完成结算”携带 runId/revision/选项 token/choiceId，AS2 将 choiceId 还原为冻结的 taskId、npcId、placementId、locationId 元组，再通过 `MapDomainTask` fresh 求解任务 active+deliverable、战斗事实、NPC 驻点与地点准入；返回目的地计划后同步走正式返回。没有 Web 打开/关闭交接，也没有奖励终态二次导航。求解期间阻止重复确认及另一路返回；任务失效、暂停 lease、换档/换关、旧回包不能开始返回，失败提供“刷新交付”和原返回按钮。旧 `StageReturnSelection` 的只读 Web 入口仅保留 v3 Host 兼容，仍执行确认及 exact close 后两次 fresh 复核。

正式返回仍由 `_root.返回基地` 一处完成：冻结原奖励快照 → durable 保存 → 接受一次淡出 → 清理关卡并装载目标场景。目的地优先级为死亡医务室、有效剧情 EndFrame、明确选择、进入选关前实际所在场景、旧返回帧兜底。只认 StageManager 实际加载的 EndFrame；不把关卡索引中的标注冒充已生效剧情。`StageReturnFlow` 的目的地、加载 token 均不进入存档。

主 XFL 淡出接口新增返回 token 和明确的 Boolean 接受结果；繁忙淡出返回 false，保留原重试路径。根跳转先校验 token 再改变关卡标志，目标 gameworld 在 attachMovie 时取得该 token。SceneReady 在加载主角及队友之前捕获 world、token 和普通对象 readyIdentity，装载完成后一次发布这三个参数；同一 run、新场景身份、目标场景与 token 全部匹配才确认到达并打开战利品。旧场景事件、迟到淡出、ABA runId 和重复关闭不能启动第二次导航。普通地图导航到当前地点直接成功，不再次淡出。

2026-09-11 首轮人验：U1/U2 通过；U3 在大学城周边·地狱主动选择 Bat 后只返回一次，但奖励面板没有打开，下一场被 `pending_stage_settlement` 阻断。现场 `stage.settlement.1` 的螺丝套件 ×4、remainingManifest 和空 receipts 完整保存。真实 CS6 MovieClip 回归证实：旧剪辑移除后，同路径创建新剪辑，旧引用与新引用 `=== true`；此前普通 Object fixture 的 41 项未覆盖该 AVM1 语义，不能据此宣称真实到达通过。

修复将 `__stageReturnWorldIdentity` 作为每次 sceneInit 创建的普通对象，返回前和恢复前保存该对象快照，SceneReady 显式传入预先捕获的身份。迟到事件禁止在消费端重新从 MovieClip 取身份，确认过的旧场景也不能向同路径新场景转移“继续领取”资格；后续正常场景的 fresh SceneReady 可重新确认。任务选择的异步 guard 同步采用此身份，只清理仍属于旧选择的等待，不撤销新的选择。生产日志增加 `[StageReturn] arrival=confirmed/rejected`，只在有待领的实际场景就绪事件记录。本次只需发布 asLoader；Host/DLL、主 SWF、存档格式和奖励 manifest 均不变。51 项返回回归含真实 MovieClip 替换、恢复、迟到事件、显式续领及选择回调；既有奖励回归增加真实剪辑到达后进入 Loot 的覆盖。真实业务复验仍待用户继续 U3。

旧 v1 结算记录继续可读，旧 `deliverAfterSettlement=true` 被忽略并在后续正常持久化时写为 false；领取剩余项、报表、settlementId、收据和已发资产不重置。重启/换档不恢复选路，待领只在当前正常读档入口的新场景就绪后恢复。关卡 Loot 准备/展示期阻止 NPC 任务交付展示；任务仍需到达后由玩家与 NPC 正常对话完成。奖励根事务本身沿用既有逻辑。

协议增量：Host sync 发 `stageOutcomeSync v:4`，投影在 v3 的 `canSelectReturn` 基础上新增严格 `returnOptions:{status,token,choices:[{id,taskName,locationName,npcName}]}`。status 为 none/loading/ready/error/confirming，none 仅用于不能选择交付的状态；ready 可为空，confirming 必须有选项；Host 兼容旧 v1/v2/v3。动作 v3 的 `confirm_return` 新增 `choicesToken`、`choiceId`，`refresh_return` 无额外字段，继续沿用 runId/expectedRevision/intentId 防旧手势。普通返回、复活和续领保留 v2；v2 `select_return` 和任务面板 `stageReturnSnapshot`/`stageReturnConfirm` 仅作旧 Host 兼容。MapDomain v2 bootstrap 添加只读 `locationLabels`，来自地图定义 label。此轮下拉栏须同步更新 Host candidate 与 asLoader；U3 场景身份修复本身仍只涉及 asLoader。正式安装的累计闭包还包括主 SWF、Web 和地图数据，当前均未正式部署。

地图分批：M1 六名基础 NPC、M2 十名营地/彩蛋 NPC、M3 人修罗的两个条件驻点已按现有脚本登记，新增幸存者营地和彩蛋两个地点。共 17 名 NPC、18 个驻点，保留 `legacyWorldAdapter` 和原生场景中的 NPC；不冒充现代 worldBinding 已接入。`unique` 只对明确登记的人物解析当前唯一驻点，原有 `multiple` 及现场空 hotspot 的旧匹配不改。人修罗按 1000081/1000082 切换；阿卡身份仍未确认，20072/1000081/1000082 三个任务保持未映射。小马、测试空间、同盟下水道、界外街道四个旧场景暂不开放。

静态覆盖为已加载 244 个任务中 241 个交付 NPC 名称有登记，共 42 个地点；不是 241 个端点当前均可到达，也不是物理可达地图全量覆盖。逐驻点脚本、发布 SWF 哈希和条件证据在 [coverage-evidence.json](../tools/quest-return/coverage-evidence.json)，[verify-coverage.js](../tools/quest-return/verify-coverage.js) 使用生产 C# 投影校验 31 个条件边界。修正两个场景共 4 处失效 Include href 后，营地 XFL audit clean；主 XFL 和彩蛋旧 libraryItemName 问题与基线一致，无新增 linkage 冲突，不在本轮批量修复旧美术。

自动验证入口及证据分层见 [测试指南](../tools/quest-return/README.md)。验收档生成器从只读种子保留角色装备和基础剧情状态，仅设置两条目标旅程的任务进度；恢复档留一个背包空位，必须通过真实通关产生奖励，不伪造 pending。人类需在隔离候选完成大学、彩蛋和部分领取后重启三条旅程。构建/自动测试通过不代替这些体验与保存回读验收。

## 0D. 2026-09-08 返回失败后的原生重试入口

**最后核对代码基线**：release source `1e24fca52165e909fd53743f30105487a89708a4`；当前为 `HUMAN_ACCEPTANCE_PASSED / promoted`（限下述维护者反馈与现场范围）。正式 C# runtime 已完成双构建共识和原子 promotion，配套 `scripts/asLoader.swf` 保留兼容旧 Host 的 v1 投影；完整身份见 [runtime 发布记录](runtime-build-reproducibility.md)。新报告的选关关闭掉前台已实施独立修复，机器/现场边界见[焦点诊断 §9.13](焦点管理-诊断与卡顿排查-2026-05-24.md#913-2026-09-08选关关闭前的前台交接)。

修复两处已由故障注入复现的缺口：奖励进入 `prepared` 后存盘失败导致原生入口消失；durable 已通过但淡出失败后，`_returnRequested` 阻止原生入口重试。`prepared` 仍是冻结奖励事实，`_returnRequested` 仍保存已通过 durable 的事实；均不为了重试回滚或重新随机奖励。AS2 以仅存在于进程内的尝试/失败记录保存当前 run 与 gameworld 引用，只有该上下文中的明确失败允许重试；正在执行、已成功转场、旧 revision/intent、换场景或新关卡均不能借此再次退场。

根 `_root.返回基地` 在准备、flush、fade 边界登记结果，所有原生、地图、设置调用继续共享此函数。准备失败、保存失败和转场失败分别投影 `settlement_prepare_failed / save_failed / transition_failed`，未分类的入口异常为 `return_base_failed`。失败不改变持久化结算格式；成功与 SceneReady/结算终态清理进程内记录。奖励已冻结时，不再提供复活这一相邻资产操作。

原生投影通过 exact `stageOutcomeSync {task,action,v:2}` 启用 `stage_outcome.payload.v=2` 与新增必填 `returnFailure`（空串或上述四个错误码）。AS2 默认仍发送严格 v1，收到旧 Host 的 v1 sync 时保留原形状；新 Host 兼容解析 v1/v2。动作协议继续是 v1，沿用 runId、expectedRevision、intentId，不增加存档字段。Host 只显示 AS2 授权：失败时保留原因与“重试返回”，是否启用仍由 `canReturnBase` 决定；普通 `prepared` 转场保持隐藏，失败卡不混入交付/复活按钮。

验证入口保持 `scripts/run-map-loot-tests.ps1`，StageRunSession 新增三类失败的原因、v1/v2 握手、旧手势拒绝、原生重试、奖励/战报/结算 ID 复用、重复请求及下关准入回归；同时运行 `scripts/run-map-domain-tests.ps1`、Host StageOutcome/RightContext/Map 回归和地图 Web QA。人工阶段只需从候选完成正常通关后的地图开关、原生返回/领奖与再次入场；故障注入由机器承担，不要求测试员制造真实存盘故障。此补丁不声称根治“地图关闭后 Windows 未向 HUD 投递物理点击”的另一条现场问题。

开发复验现统一使用根 [本地开发启动.cmd](../本地开发启动.cmd)，按当前源码身份复用或构建隔离候选；录制沿用根 `config.toml` 的 `diagFocusTrace` 设置。以下 `tmp/runtime-candidates/v2/return-retry-v1` 为已完成验收的历史候选记录，其当时仅在子进程开启焦点录制：identity `B9343311AA442A29F33728C1D365EB7FE9E5688D358B7DA8983211363F76B1FD`、33-file closure `51EED3F7F6E37C277F76792C48A4FCFF8E80657A9E3D838F6A7C51404B39E241`、Core SHA-256 `362722C7E5972E177DD934B13C56033450E4EBAF0F83F6A50474192270BCE400`。实际进程 16052 的路径/identity/bus 与前门画面已核对，未确认进入玩家存档；检查后清理了该自启进程，因前台激活不可用未取得正常退出专项证据，不据此声称游戏 E2E。人工只需确认：通关后开关地图再使用原生返回并领取非零奖励，能够再次入场；有可交付任务时再确认原“前往交付”仍在领奖关闭后正确导航。

机器证据：Host 定向 88/88，Windows PowerShell 5.1 canonical Launcher 4,807 通过/3 项既有显式跳过；地图 46/46、Settings 47/47、Web 54/54、Panel contracts 70/70。最终 AS2 496 + Loot 267 + Planner 12 共 775 项，另有 BoxInteractionArbiter 13 场景/53 断言；runId `085d6d42865041398a0a146342a035d7`。该次 runner 先达到 300 秒上限并退出 1，原 Flash 进程随后完成；保留原超时记录，按相同 runId 的唯一 Start/Complete、全部成功计数、无失败标记、Compiler 0/0、Output `[compile] done` 和 0 次 32K retry 回收了完整证据。不能将这段历史改称 runner 首次退出 0。新增回归还覆盖更换 gameworld 后旧重试失效，以及已结算普通场景的设置返回不被新尝试门阻断。

最终 `asLoader.swf` 为 1,280,426 字节，SHA-256 `45CC7E676418BBA4FFA9FD95129B89F485F8C31537A1519FA331E82F7C296278`；fresh CS6 publish Compiler 0/0，SWF 结构/解压长度与新方法常量核查通过，最大函数 50,569 字节。publish-only 没有新行为 trace，行为结论来自前述真实 TestLoader；本机 FFDec 缺 Java，未宣称反编译通过。候选 UI 的“结算准备失败 / 保存未完成 / 返回未完成 + 重试返回”已用该候选 DLL 实际渲染核对。所有原始/派生证据在本机 `tmp/return-retry-fix/`；该施工交付时点尚未提交或发布。

维护者于 2026-09-08 反馈另外两项验收“看起来正常”，同时报告从选关进入瞬间游戏掉前台。自动包 `auto-20260908-153450-642-62644eeb4ab644fb831ce951a8102052.zip` 绑定相同候选 Core/asLoader、PID 11240，14 项哈希匹配、Host 279 与 AS2 7 条事件连续。15:33:42.917 进入 DEATH MATCH入门赛；15:33:42.958→15:33:43.211 的选关 SW_HIDE 前后，前台从本游戏 overlay 变成 ChatGPT，两次恢复分别 skipped_external/gate_skipped；主窗口与 Flash 仍 visible=true，HUD 随失活隐藏，15:33:44.645 重新激活。该序列证实掉前台，尚未区分外部主动激活与隐藏面板后的系统选窗，不指认 ChatGPT 为根因，也不改动返回重试的已验证结论。日志独立证明原生 return_base → durable → 基地 web_active → claimed 与正常退出；本轮奖励始终为 0，未出现 return_deliverable、领取或再次入场，因此不把人类反馈扩写成这些分支的日志证明。现场分析在本机 `tmp/focus-stage-entry-20260908/`。

后续 `dev-handoff-v2` 现场已补齐黑铁会通关后的 3 行非零奖励领取、`claimed` 与下一关成功入场，并确认两次选关不再掉前台；维护者确认体验正常并授权发布。此轮实际进程、前台交接、普通日志覆盖与已收束告警见[焦点诊断 §9.13](焦点管理-诊断与卡顿排查-2026-05-24.md#913-2026-09-08选关关闭前的前台交接)。没有真实失败后的手动重试或 `return_deliverable` 现场，因此这些分支仍使用既有故障注入/协议回归证据，不扩写为人工旅程。

## 0C. 2026-09-08 地图主动撤退入口

**最后核对代码基线**：release source `34a944055880f5e150cdf25053fffc4fd238cce7`（2026-09-08）；地图中途撤退为 `HUMAN_ACCEPTANCE_PASSED / promoted`，已完成本地 X509 与 GitHub OIDC 双故障域共识、40/40 policy、原子部署及根 verifier。完整身份与发布记录见[runtime 构建复现文档](runtime-build-reproducibility.md#2026-09-08-当前正式发布地图主动撤退入口)，不扩大现场验收范围。

战斗地图继续允许阅读、禁止普通 `navigate/open_stage_select`。地图顶部直接显示 AS2 授权的“撤退并返回”；活跃关卡明确说明保留已获得物资、不获得通关奖励，胜利改为“返回并结算”，死亡沿原有医务室返回规则。入场、转场、待领奖励只显示原因和下一步，不重复开放逃生。设置页与右上状态槽的现有行为不变。

`StageRunSession.getMapReturnBaseState()` 独占资格；`MapPanelService` 在地图读取回包的 `returnBase` 附带 `mode/available/runId/revision/token/acceptedToken`，不改 C# 地图规则、作者预览或持久化存档结构。短期 token 绑定本轮会话版本与实际 gameworld，场景或状态变化即失效；无 run 的 legacy battle 仍受 gameworld 绑定。地图 `return_base` 只接收 `v=1` 与 token，经 Host 的 active map 实例检查和封闭参数校验后调用现役 `_root.返回基地`，不接收目的地或胜负结果，也不放宽普通 NativeHud 返回的活跃存活限制。

返回回包在淡出前保存完整 class-level correlation。冻结、flush 或转场拒绝时地图保留并允许重试；同一成功 token 只返回既有结果，不再次执行退场。Web 等待期间禁止重复点击和主动关闭；超时后只查询当前资格及已接受 token，确认成功才关闭并释放既有 Panel 暂停，无法确认时提供“核对返回状态”及关闭地图，不自动重发撤退。提交前的迟到读取不能清除提交后的等待状态，旧面板响应不能关闭新实例。实际基地 SceneReady、奖励面板和迟到判胜清理继续复用 §0B、§5。

验证入口：`scripts/run-map-domain-tests.ps1`（新增主动撤退资格、失效、失败重试和重复成功检查）、`scripts/run-map-loot-tests.ps1`、`scripts/run-settings-tests.ps1`、`node launcher/web/modules/map/dev/run-qa.js --browser=edge`、Host `MapTaskResponseTests` 与相邻 Panel/Settings 回归。随后发布 `scripts/asLoader.swf` 并构建独立 runtime candidate。后续开发验收统一从根 [本地开发启动.cmd](../本地开发启动.cmd) 选择或构建当前身份的隔离候选；本节 `map-return-ready-v1` 仅保留为原验收历史，不替换正式 runtime。

人类验收只需覆盖：未通关时从地图撤退后任务未误完成且能重新入场；正常通关后从地图返回并领取奖励；死亡后从地图返回医务室且输入正常。机器证据与候选身份在本节收尾记录，不能代签这三条实际体验。

维护者反馈实际测试未见明显问题。08:24:01 与 08:25:35 两次 `mapPanelReturnBase` 均得到成功回包、`retreat` 冻结、flush/shadow 确认和地图 exact close；首次结算于 08:24:05 终结，08:24:12 再次入场成功。全段 27 次 FocusRestore 成功，没有撤退链保存失败或重复退场；最后一次在结算面板主动退出，待结算记录已落盘。08:24:19 的胜利返回和 08:25:02 的死亡返回完成零奖励结算，但没有地图返回命令，因此不算新地图按钮这两个分支的现场证据；全段没有实际物品领取，非零奖励领取与退出后恢复也未在本次现场覆盖。该限定验收与用户发布授权分别成立，不扩大为完整产品或正式入口 `standard_entry_verified`。

机器回归：地图 Web 54/54，1024×576 撤退交互另通过；地图 AS2 46/46（runId `6ad2dded8cf44ce1b5d74fe0acd25786`），结算 739/739（Loot 267、Planner 12、StageRunSession 460，runId `22a9e71fd9e347e4bb66574fd851547e`），Settings 47/47，均 fresh Compiler 0/0、32K retry 0。Host focused 106/106、Launcher 全量 4,800 通过/3 项既有显式跳过，Panel contracts 70/70、文档治理与 diff 检查通过。CS6 发布 `asLoader.swf` 为 1,277,231 字节、SHA-256 `FA4F449935D560AD4AB3FDC4F63B17B16CA200D1591A8D2934FB15D7A6F60F8F`；fresh Output/Compiler 0/0、FFDec 639/639 导出确认新命令、资格投影、class 回包和原落盘门进入产物，最大函数 50,569B。publish-only 未产生新行为 trace，行为证据取前述 focused suites。

本地候选 `tmp/runtime-candidates/v2/map-return-ready-v1` 绑定 identity `3061231FE8F8F20C691E4F64DD349A8232CE6640E93C66ACB20FEC6DA6A849C4`、33-file closure `1B091DC431F436F5084BDD93FB62025150E638BB334F66CFC91959403548BD81`、Core DLL SHA-256 `A5FFA1FAF6A198C311720E7A79D38E5CC3F2E5BE7F8BA1099AF3280A8492CEE5`。`automation/start.ps1 -CandidateRoot <该绝对路径>` 已通过 integrity-only 校验并启动该候选下的 Core EXE（本轮 PID 27344），总线 ready、实际 runtime 身份匹配；这只证明候选启动，不声称三条游戏旅程通过。上述候选阶段未修改正式 EXE/runtime/consensus；后续发布状态另由本节与 runtime 发布文档记录。原始机器日志与界面截图留在本机 `tmp/map-return/`，不入库。

发布准备按现役生成器同步五份落后于当前真源的派生目录：任务目录 243→244（补任务 20072），竞技场扫描关卡 215→216、元战队 2080→2081，并同步兵种参数与自定义预设。未新增任务或改写关卡真源；生成产物须在冻结源码后重放 prepare 并通过完整 production policy，再请求云端共识。

首份请求 `A550C3EF53B7725D136C40EA3EA36C10F86F565BC2BB67D9D4351872F95A3EBE` 在本地完整政策门为 36/40，未创建远端标签或调用云端。发布准备进一步刷新材料 sidecar 的装备来源摘要，字典正文和 224 项材料不变；新增撤退按钮的两处颜色字面量改用全局 `--launcher-bg-0`，WB130 限额未放宽；浏览器额外断言普通地图中按钮背景有效，避免误用仅 workbench-shell 可见的主题变量。商店头像按当前彩蛋地图真实 SWF/XFL 重烘焙，唯一 linkage 链为 `464→270→268 / frame 1`，校验器同步钉死这个已验证的新地图根编号，未放宽身份、帧数、配饰或几何检查。34 项来源/清单/图片闭包通过；27 张图片字节不变，7 张各有 5–300 个可见像素的细微差异，尺寸和 alpha 边界一致，抽查最大差异样本外观一致。上述修正只改变政策域及完整源码树，重新建请求并 supersede 首份请求；本地签名产物仍按同一 build identity 复用，最终完整政策收据和云端证明必须绑定最终 source。

## 0B. 2026-09-07 撤退后迟到判胜与任务误完成修复

**最后核对代码基线**：合并提交 `0f151b17630cc490c0f111b354ad44962bba36c3`，包含主线 `8ee4ed07d0` 与修复 `7f317f2102`。隔离副本人类验收通过，合并后的自动回归、CS6 重编与反汇编验证通过；该提交已进入本机主线，并完成正式目录启动与独立测试存档加载核对。

现场在游寇基地进入后约 9 秒从设置返回基地，`StageRunSession` 正确冻结为 `retreat` 且奖励为 0，基地却出现 STAGE CLEAR 和任务可交付提示。生产 AS2 回归已复现其业务写：`StageManager.clear()` 把 manager 置 inactive 并清空关卡列表，却没有同步关闭 `WaveSpawner`；全局帧更新仍能送达波次结算。`clearStage/finishStage` 缺少 inactive 拒绝，旧 `_root.关卡结束` 又在会话拒绝胜利后继续调用真实 `FinishStage`，导致撤退战报与任务条件分叉。

- 正规返回获准后，`StageManager.clear()` 先置 inactive，再复用 `closeStage()` 停止刷怪时间轮并清理关卡事件；不依赖主时间轴 unload 的先后顺序。淡出拒绝时仍保留原有重试语义。
- `clearStage/finishStage/failStage/nextStage` 拒绝 inactive manager；`WaveSpawner.finishWave` 拒绝已关闭或结束的刷怪器。
- `_root.关卡结束` 必须先取得 `StageRunSession.claimVictoryCompletion()` 的本轮一次性资格，才允许动画与任务条件写入。无会话、撤退、失败、已返回和重复回调均拒绝；manager 预先提交 victory 的正常流程继续成立，下一轮 begin 重置资格。该资格仅在内存中，不新增存档字段或 Web/Host wire。

`scripts/run-map-loot-tests.ps1` 的模板直接装入生产任务脚本，新增 34 项断言覆盖迟到波次、判胜事件、旧根入口、正常通关、低难度任务条件、重复回调、胜利后死亡返回及不重启的下一轮。相同用例在旧代码得到 StageRunSession **434 通过 / 17 失败**，修复后 **451/451**；连同 Loot **267/267**、Planner **12/12** 为 **730/730**，另有箱体交互 **53** 项断言通过。两次均取得唯一 fresh runId、Compiler **0/0** 与 32K retry **0**；原始日志保留为本机证据，不将测试员日志或存档入库。

相邻回归为 Settings **47/47**、TimePool **46/46**、Warlord SubStage **78/78**、Warlord Action **97/97**，AS2 合计 **1051** 项断言通过；面板契约 **70/70**、214 个关卡文件的 TimePool 静态校验及文档治理通过。各 Flash suite 均有 fresh Compiler **0/0**、单一行为块与 32K retry **0**。人工验收候选的 CS6 产物为 `asLoader.swf`（1,265,660 字节，SHA-256 `86A5D962BCC03AA2064F8CC868DD6F68F8A25517A7DA7AC0CCC9A18BB653F806`）；FFDec 成功导出全部 633 个脚本，并核对生产根入口先调用胜利资格门、manager/spawner 的 inactive 拒绝确已进入字节码。

维护者于 2026-09-07 确认隔离副本可工作。现场日志记录 10:02:13 设置返回后为 `retreat / remainingRewards=0`；10:03:30 从真实 SOL 重载仍为主线 23、`td:0 / tdr:0`；10:04:35 正常胜利，随后领取 3 项奖励并进入 `claimed / remainingRewards=0`，10:05:03 保存主线 24，存档中任务 23 已交付、任务 24 仍待完成。20 次 FocusRestore 均成功，无 ui_stale/hung_window；前门阶段的前台句柄空窗仍有正常 UI 心跳，技能清理一次超时后在 callId=2 重试成功。该样本支持本修复限定旅程通过，不宣称焦点专项根治。

合并主线 `8ee4ed07d0` 后，四个修复生产源文件与人工验收候选逐字节一致，保留新增的 `MinAliveEnemies` 事件条件、角色标记与装备逻辑。合并后重跑结算 **730/730**、箱体交互 **53** 项、Warlord SubStage **78/78** 与 Warlord Action **97/97**，静态 TimePool 覆盖 **215** 个关卡文件；CS6 Compiler **0/0**，最终 `asLoader.swf` 为 **1,266,440** 字节、SHA-256 `40F274EA7B8DE5C178B00A66C6F2B9EE02876A20204CB747ED72CBCCBF8FFDF7`。FFDec **633/633** 导出确认同一产物包含胜利资格门与主线新增事件/装备代码。

修复编译目标为 `scripts/asLoader.swf`，不刷新主 XFL 或独立美术 SWF。现役 Launcher EXE/runtime 未修改，本轮不产生新的 Launcher 共识构建。主线合并后从正式目录启动实际 Core 进程，核对相同最终 SWF 哈希；10:37:22 日志确认独立测试槽 `cf7_retreat_formal_20260907` 加载，10:37:23 完成场景 reveal，现役 runtime 的 33 文件完整性校验通过。此次正式入口机器检查范围为启动与读档，完整撤退、重启和正常胜利旅程由上段已通过的人类验收覆盖，无额外人类验收前置。测试槽与隔离工作树在交付后清理，原始日志和测试存档仅保留在本机证据目录。

## 0A. 2026-08-30 奖励持久化、立即投影与自动入栏增量

测试员实际遇到了关卡结束后“前往交付”迟出、返回基地后奖励无法安全收取、焦点异常时不敢触碰推荐链路，以及领取药剂落入背包。此次增量冻结以下现役合同：

- `FinishStage` 递归完成较低难度任务时延迟中间投影，只在最外层立即执行一次 `UpdateTaskProgress()` 与达成检测；NativeHud 不再等待后续偶然刷新才出现“前往交付”。
- `StageRunSession.prepareSettlement()` 在离开战斗场景前把一次性随机结果、行动报告、remaining manifest、单调 `settlementId` 与有界 operation receipts 写入 `_saveExt.stageSettlement.v=1`。只有 `_root.强制存盘() === true` 才允许转场；false、异常或缺失均保留同一奖励和同一 id，只允许重试，绝不重新随机。
- `SaveManager.unpackGameState()` 在资产恢复后重建 pending settlement。`LootContainerService.beginStageSettlement()` 同时读取 durable receipts，复原 operation journal、`authorityRevision` 与 `lastAppliedOperationId`；receipt 的 revision、领取数量或 remainingCount 不连续时 fail closed，不把损坏记录冒充成功领取。
- 单领在成功回包前、批领在批尾、结算终态在释放内存 authority 前分别执行 strict durable flush。flush 未确认时保持 `LOOT_COMMIT_PENDING`，只允许同 operation 或 causal query 续跑；终态把 pending 清成有界 terminal marker 后与玩家资产同次落盘。
- Loot command 升为 v2，目标为 AS2 权威的 `自动`，活跃响应固定返回 loot、背包、药剂栏三份快照。药剂按“最近耗尽的同名 affinity 空槽 → 已占用同名药剂最低物理槽 → 背包同名栈 → 背包最低空槽”规划；从未绑定的新药剂仍进背包，不擅自占用空药剂槽。

当前明确留给维护者讨论而未擅自施工的两点：持续存盘失败时是否提供“放弃本轮奖励并返回”的不可逆出口；畸形或未来版本 pending settlement 是否允许游戏内 quarantine/repair。二者都涉及丢奖励或改写诊断证据，不能由自动修复替玩家决定。

最新 fresh focused 证据为 runId `db4724af9f5c4e35b9f7f87054ba70d2`：Loot `165/165`、Planner `9/9`、StageRunSession `372/372`，总计 `546 passed / 0 failed`，Compiler `0/0`、32K retry `0`；包含 `claim(rev2) → suspend(rev3) → resume(rev4) → claim(rev5) → restart` 的真实状态迁移夹具，并证明 receipt 以原始/剩余 manifest 的精确数量链防复制或跳领，非资产生命周期只允许造成 revision 单调跳号。Character focused runId `66b0b0cf3cf8451b9f7d5cd6506e40b0` 为 SaveManager `231/231`、CharacterBuild `211/211`；PlayerAsset runId `96774078d4884214ab1be55c447284a4` 为 `113/113`，两者均 Compiler `0/0`、32K retry `0`。

最终自动闭包另含 Equipment AS2 runId `1564380c6a0b458aad719b7664e286b1` 的 `88/88 + Inventory 170/170`、Loot/Equipment/PanelFocus focused xUnit `317/317`（focus 子集 `61/61`）、Launcher 全量 `4449 pass + 3 explicit opt-in skip / 4452 total`、Panel contract `68/68`、Loot Node `58/58`、KShop Edge `155/155`、Equipment Tuning model `82/82`、offline journey `9 suites`，以及三视口各 `147/147`。fresh asLoader publish 由新鲜 Output Panel 与 SWF 刷新证明；publish-only flashlog 未刷新，故不拿旧 trace 冒充行为证据。产物为 `1,200,109 bytes`、SHA-256 `6638A70485BBC79D950458D11F69FE738DC7D41604945F66A729DAA90B780107`、`10,683 functions`、最大 `50,215B < 60,000B`。

异构复核前的早期隔离候选曾达到 `candidate_built / NOT_DEPLOYED`：root `tmp/runtime-candidates/v2/c-4b3dfec54046-08846e81b3-20260830t011547732z-cb9d862b`，Core SHA-256 `173EA2F77DF0B3BEB4BFFEB1AAE679B7B34608E1D5434449F44EDADB2F287593`，build identity `4B3DFEC54046494CFCC627212586D72F447D7E6E67FCDA9276569D3032A4FEB9`，payload closure `9CBEE0CDEA19B3B28BDDE9DB0B53489E816207A56175E06241DE93E683B855F2`。它未包含随后发现的 settlement revision-gap 与 Host detached-query v2 修复，现已 supersede，只保留为历史证据；正式 v2 发布身份以下段为准。这些机器证据都不代签 QQ/直播前台切换、实际关卡返回、领取后重启读回或人类观感。

2026-08-30 维护者明确授权本增量进入不可变 source tag、双 signer / 双 faultDomain 共识与原子 promotion。2026-09-19 维护者确认 #72 现场复验已完成：直播/QQ 抢焦、战斗空调制关闭、通关后立刻前往交付、领取后重启继续均通过；槽位血瓶三来源回原槽由 #71 同日现场收口。该回执只关闭 08-30 测试反馈增量的现场门，不把正常样本扩大为原始焦点事故根因已解，也不代签输入/WebView 或其他焦点专项；这些专项继续按各自文档保留独立状态。

正式列车绑定 release source `5789d597fbb7af32753fe4a35887b1f2a3a34e10`、tag `runtime-build-v2/20260830-tester-feedback-stability-v2`、tree `f0151025a88c416a5580ca658c9917ca3a922b4a` 与 request `90E4BFB9875C73EE6672E89F404763C68E2BF33184AD2ED68421D5C975ECEED6`。本地 X509 `physical-host-a` 与 GitHub Hosted OIDC/Sigstore run `33288898204` 对 identity `9B146D22C82925853757DCA8D63CDDBECD31CD19C43EC1771F6B26D8F5824CEE`、closure `C8B22C4532AD259E4C514BED30C87DC016E2FE17F9C001158F4CF18F900E1C94` 达成双 signer / 双 faultDomain 共识；39/39 production receipt SHA-256 为 `E35133850D7DBAD88B3AD9EF28ACC44E9DA8D097D29C3EC719C6A1294578FF79`。deployment `3e23bda255dae09e20e309a12c5b21d86b28f347` 与 audit run `33289302965` 已通过，明确输出 `state=promoted`、`deploymentChanged=true`。首个 v1 请求因材料目录 provenance 过期以 38/39 停止，未发起云构建、未 promotion，旧 tag 保持不可变。

## 0. 2026-08-28 地图绕行、焦点与转场增量

测试反馈证明旧实现允许胜负终态仍从地图 Web 直接导航：AS2 已判定玩家留在战斗关卡，地图却把 `navigate/open_stage_select` 当普通热点动作发出；随后 Flash 已切到基地房间，而 `StageRunSession`、右上关卡决策和 NativeHud 手势仍保留战斗生命周期，形成“地图已离开、右上条残留、人物输入像失焦”的跨栈裂缝。帧率图继续变化只说明渲染循环仍在，不是卡死或性能归因。

本增量冻结以下合同：

- `StageRunSession` 是所有关卡开始、结束和返回基地的唯一会话权威。地图在活跃/结算中的关卡仍可打开和阅读，但 `navigate` 与 `open_stage_select` 必须显示锁定原因并零发送；选关、难度、任务直达、竞技场/外交入口、旧入口及新建角色转场都先取得 exact reservation，再允许首个破坏性写入或淡出。异步加载统一采用 pending → exact commit；失败、supersede 与迟到回调不能消费新请求。
- `_root.返回基地` 只有淡出成功后才清 `StageManager` 与战斗标志；淡出同步异常回滚 `新出生/场景进入位置名/关卡类型` 并保留可重试会话。HP/MP、限制、HUD 与 BGM 是 best-effort 投影，任一异常不得阻断同一次淡出。`_root.关卡结束` 先提交 outcome，视觉异常也不得阻止真实 `FinishStage` 恰好一次。
- NativeHud 按下时冻结 exact widget/action/revision；release 只接受同一命中。suspend、hide、owner/session 变化、capture loss 或在按钮外释放都取消手势，不能把地图卡拖到关闭、把旧 revision 的“回基地”重定向到新按钮，或在恢复后补发旧点击。
- Web Panel 关闭只在“关闭开始时 CF7 在前台”且“恢复前再次读取到 CF7 仍在前台”时恢复 Flash 焦点。玩家在关闭期间切到 QQ、浏览器或其他窗口时必须 fail closed，不得由延迟回调抢回前台。
- `remaining=0` 只在 `sourceKind=stage_settlement` 且存在有效冻结行动报告时允许进入 `LOOT_SUSPENDED`，以便零奖励结算仍可展示/关闭；地图箱零剩余继续拒绝，不能借空结算绕过 source/anchor authority。
- Stage Select、任务直达、竞技场与设置页返回基地的 AS2 回包在淡出前写入 class-level exact envelope，淡出后只发送预序列化 wire；Host 只接受正整数 `callId`，malformed、unknown、stale 响应均不得消费 pending。Stage Select 的普通关闭必须先让 `Bridge.send` 同步接纳关闭消息，再销毁本地 Panel；`false` 或抛错时保留 owner、pending/busy 与可见 `send_failed`，允许玩家重试。

该增量完成自动门和 isolated candidate 后必须停在真人复验：战斗中地图可读但不可离图、右上 exact 点击可返回且不残留、外部窗口不被抢焦、跨按钮拖放不误触。未通过前不得把既有 A3 的 `promoted` 状态外推给本增量，也不得创建 release tag、请求云端共识、promotion 或部署提交。

2026-08-28 自动门已闭合，但仍不代签上述真人复验：

- fresh map/loot runId `cc5d27693006498cb895c56633d79230` 为 Loot `154/154`、Planner `9/9`、StageRunSession `333/333`，唯一 block `496 PASS / 0 FAIL`；fresh Settings runId `c14e9ad00f1e47f3a8684d43ef7ab041` 为 `46/46`。两者均为 Compiler `0/0`、32K retry `0`；前者真实执行生产 `_root.返回基地/_root.关卡结束`，覆盖预载 staging、drop update 抛错不部分提交、同 MovieClip 连续两轮死亡/复活与技能门恢复。
- Launcher 全量在 exact SDK `10.0.300` 下为 `4346 pass + 3 explicit opt-in skip / 4349 total`；相关 Host focused 为 `143/143`，布局 focused 为 `42/42`。Web 为 Map `51/51`、Stage Select `55/55`、Tasks `63/63`、Settings `18/18`、Panel contracts `5 domains / 31 commands / 0 errors`、selftests `68/68`，全部无 page error、failed request 或 broken image。
- asLoader 精确 publish 只编逻辑注入层，产物 `scripts/asLoader.swf` 为 `1,179,458 bytes`、SHA-256 `04A0445EEF6F40EB079ED610D2F03F66E295B59C4A40983585DFD37FA8023451`、`10,549 functions`、最大函数体 `50,069B < 60,000B`、Compiler `0/0`；FFDec `21.1.1` 以 exit `0` 导出 `621` 个脚本，并定点确认 alive baseline、奖励 staging/提交顺序、四类 exact response envelope 与 Stage Select 预序列化回包已经进入产物。publish 模式未刷新 trace，行为结论只来自上述 fresh focused TestLoader。

维护者已在 fresh isolated candidate `stage-nav-revive-0829-v1` 完成下方 1–7 项真人功能矩阵并确认均有效；但复活按钮的 `复活×2.1万` 曾换行越出 32px 状态槽，因此该候选未进入发布，现已正常关闭并由布局修正版取代。

2026-08-29 fresh isolated candidate `stage-revive-layout-0829-v1` 在发布前达到 `e2e_verified / HUMAN_ACCEPTANCE_PASSED / NOT_DEPLOYED`；其 exact Core 字节随后进入正式 runtime：

- Core SHA-256 `B03C2F9453CEA7F29A986421BC7182761DEC59E80ADC1726B628B59690BB984A`；
- build identity `47001CF2926D0E47AF235AF3672BBEE984F69162570167029118FE61791A5B69`；
- payload closure `24C95A76AEF22CC40A3EE38F61EB916DF6AD664AF4F5006462452BDD80ED0296`；
- 首次启动 Guardian PID `10492`，复验重启 PID `23580`；candidate bundle integrity `33 files` 通过，两次均由窗口正常退出。维护者已确认复活行排版和两按钮点击区域有效、可工作；
- 最终 release source `b2385ee83ebd2511e501bc2b2fdd6131310aa663`、不可变 tag `runtime-build-v2/20260829-stage-nav-revive-v1`、request `C64342535E6D8CEBD88D2D359A118C75CEC967071EA00A22CEA4783A769C69E9` 已通过 39/39 production policy、本地 X509 与 GitHub Hosted OIDC/Sigstore run `33220240979` 的双签共识和原子 promotion；
- deployment commit `95dec8e1c770187c57c98be6256ece6260fbed79` 已推送，首次 post-promotion Audit run `33221250923` 明确输出 `state=promoted`、`deploymentChanged=true`。根 bootstrap `--verify-only` exit `0` 且没有产品进程残留；该验证不执行选关、死亡复活、返回基地或存档旅程。完整发布哈希只读 [runtime build reproducibility](runtime-build-reproducibility.md)、[runtime manifest](../runtime/cf7-runtime-manifest.tsv)与 [signed consensus](../config/build/runtime-release-consensus.json)。

## 1. 决策摘要

本功能拆成两个生命周期不同的界面，不再让旧 Flash `关卡结束界面` 同时承担死亡、胜负、转场和奖励领取：

- 关卡仍在运行时，由 C# `StageOutcomeTask → RightContextWidget` 把死亡、复活、胜负、返回基地与任务交付捷径投影进常驻 HUD 已有的右上条件状态槽。它不暂停 Flash，也不创建新的浮窗；玩家忽略该条即可继续探索。
- 返回基地并且人物场景 ready 后，由 Web `loot` 工作台以 `sourceKind=stage_settlement` 展示行动报告和待领奖励。普通 Web Panel 继续由 `PanelHost` 暂停 Flash。
- AS2 `StageRunSession` 独占关卡会话、胜负/生命双状态、30 FPS 帧时、击杀与物资获得/消耗事实、复活币事务、返回基地与奖励一次性随机化。
- AS2 `LootContainerService` 独占奖励 inventory、claim、revision、lease、悬挂、放弃与终态；C# 和 Web 都不能自行增删玩家资产。
- 设置页“尝试复活”与 C# 卡片的复活按钮调用同一个 `StageRunSession.requestReviveLocal`，不再依赖旧 Flash 复活弹窗。

旧 `sprite/悬浮UI/Symbol 1861` 只保留在 XFL 作为归档素材。现役死亡检测、关卡成功/失败和 respawn 不再调用其 `询问复活/关卡结束/关卡失败/使用复活币`。

## 2. 状态与权威

胜负和生命是正交状态轴：

```text
outcome = active | victory | failure | retreat
life    = alive  | dead    | reviving
```

因此以下组合都合法：

- `victory + alive`：通关后可忽略常驻决策条继续探索；
- `victory + dead`：通关后死亡，仍可复活或返回基地；
- `active + dead`：中途死亡，可复活或撤离；
- `failure + alive/dead`：失败结论不会被后续复活覆盖。

奖励生命周期独立为：

```text
none → prepared → web_active → rewards_pending → web_active
                              └→ claimed | abandoned | error
```

`prepared` 之前不允许销毁战斗场景；`claimed/abandoned/error` 才释放冻结的奖励引用。奖励未终结时，所有现役关卡入口和 `StageManager.initStage` 后置门都拒绝开始新关卡，避免新会话覆盖唯一奖励对象。

| 事实或动作 | 唯一权威 | C# / Web 职责 |
|---|---|---|
| outcome、life、关卡名/难度 | `StageRunSession` | 严格校验并展示 |
| 通关时间 | `StageManager` 未暂停 tick，固定 30 FPS | 格式化，不读取现实时间 |
| 击杀与头像身份 | 现役 `_root.发布击杀播报` 的同一规范化投影 | Web 解析 static portrait 或受限 doll tuple |
| 拾取、获得与物品消耗 | 现役 `_root.发布物资变更消息` 在领域提交后的同一规范化投影 | Web 按 gain/loss 聚合展示，不把播报当资产写入 |
| 能否复活、扣/退复活币、respawn | `StageRunSession` + `ItemUtil` + `RespawnEventComponent` | 只发送带 run/revision 的意图 |
| 返回基地与奖励随机化 | `StageRunSession` | 只发送意图 |
| 已完成任务与交付目的地 | `MapTaskNpcRegistry` + `MapPanelService` | C# 只消费 `tdr` 可路由事实，不携带或猜测目的地 |
| 奖励领取、容量、悬挂、放弃 | `LootContainerService` | Host 严格桥接，Web 发受限命令 |
| 背包/战备箱整理和丢弃 | 既有 Inventory authority | Web 复用现役 organizer |
| 材料存量 | `MaterialArchiveProjector` 只读投影 | Web 搜索与展示，无写能力 |

## 3. C# 原生层挂载与层级

`StageOutcomeTask` 不再拥有独立 HWND；它把严格校验后的 `StageOutcomeState` 交给现役 `RightContextWidget`。后者已经挂在 `GuardianForm.FlashHostPanel` 对应的 `NativeHudOverlay`，并通过 `RightHudLayout` 使用 Flash `1024×576` 逻辑画布、右上动作行与小地图共用的坐标/缩放真源。关卡决策只占动作行下方既有的 `252×32` 条件状态槽，关卡内不提供“完整/紧凑”；该选择只属于返回基地后的 Web 工作台。

状态槽继续复用常驻 UI 的 `NativeHudTheme`：同一黑底、直角 device-pixel 框、分隔线、字体基线和 cyan/gold/danger 语义色。重伤、复活中、胜负与待领奖励都压成一行；只有右侧精确按钮矩形拥有命中，剩余条带不会形成覆盖游戏的大命中区。由于它与任务播报、小地图和六入口同属一个 NativeHud surface，不再存在独立窗口夺焦、额外 no-activate 消息栅栏或单独 z-order 上界。

右侧条件槽的唯一仲裁顺序为：

```text
stageDecision > transactionDecision > actionableNotice > contextHint > hidden
```

关卡决策到达时，已排队的普通任务/公告不会丢失，其 5 秒计时被冻结。胜负决策保持常驻，不提供会把返回入口一起隐藏的伪“继续”按钮：游戏没有暂停，玩家直接忽略该条就是继续探索。胜利且没有已完成、可路由任务时只显示“回基地”；AS2 投影 `tdr=1` 时显示“前往交付 / 回基地”，失败仍只显示“回基地”。同轮后续 `dead` 会切换成复活决策；复活币大数按 `9999 / 2.1万 / 1亿 / 1万亿` 一类有界格式绘制。双按钮仍占用原有 128 逻辑像素总宽度，但按主/次操作分配为 `80/48`；动作文本使用 `NoWrap + LineLimit` 单行省略格式并缩入 1px，`复活×2.1万` 保持 11px，只有更长的合法金额使用 9px 紧凑字形，最大合法格式也不得换行。绘制与命中测试共享同一组可变矩形。复活、返回基地、前往交付和继续领取都必须发送新的 `intentId` 以及当前 `runId/expectedRevision`。

NativeHud 原有 PanelHost 生命周期负责整体 suspend/resume，因此 Web 设置、库存或结算打开时，关卡状态仍可更新但不会浮在 Web 之上。socket 断开会清除该投影，重连后 `stageOutcomeSync` 向 AS2 请求当前权威快照。层级仍是 `native cursor > HitNumberOverlay > NativeHud / Flash`，本功能不抬高整个常驻 HUD。

## 4. 复活收口与旧故障处理

旧 Flash 按钮直接改写 HP，并且 `RespawnEventComponent` 在“关卡已结束”时把根时间轴跳回 `关卡结束`。这两条分叉会让“通关后死亡”的恢复路径与正常 respawn 生命周期不一致，也是本轮必须移除的风险源。

现役复活固定为：

```text
dead + exact current hero
  → life=reviving
  → ItemUtil.singleSubmit("复活币", 1)
  → hero.dispatcher.publish("respawn", hero)
  → RespawnEventComponent 恢复实际 HP/MP
  → StageRunSession.onHeroRespawn(exact hero)
  → life=alive
```

约束：

- `RespawnEventComponent` 的第一个形参就是目标单位；EventBus v3 的 scope 只绑定 `this`，不会把 scope 隐式注入形参。因此复活发布必须像 `ZeroHPDetector` 一样显式携带 `hero`。第一轮隔离候选的失败正是零参数发布导致监听入口拿到 `target=undefined`，异常被事务层捕获后退款并恢复 `dead`，于是玩家伏地且弹窗重现；现有 focused 门用真实 `EventDispatcher` 固定覆盖该生产分发形态。
- `RespawnEventComponent` 必须在恢复 HP/MP、动画与 TargetCache 的同一生命周期显式执行 `target._visible=true`。旧路径曾在英雄复活后无条件隐藏 MovieClip，形成“HP 已恢复、怪物可继续攻击，但玩家不可见”的半复活状态；C# 迁移后不能再依赖旧关卡结束时间轴替它恢复显示。
- 同一次 respawn 必须显式重建存活基线：`target.倒地=false`、`target._killed=false`、删除死亡诊断 latch，并调用 `WatchDogUpdater.reset(target)`。普通技能入口会同时受 `倒地/_killed/WatchDog` 约束，而小跳例外不经过同一技能门；因此“复活后只有小跳可用”不是焦点争夺，而是同一个英雄 MovieClip 的死亡标志未复位。
- 只有 `TargetCacheManager.findHero()` 返回的同一 MovieClip 且实际 `hp > 0` 才能清除玩家死亡；佣兵或敌人 respawn 不得误改 life。
- 重入时 `dead → reviving` 先发生，重复点击不能重复扣币。
- 禁复活、没有复活币、正在返回基地、hero/dispatcher 缺失均在写前失败。
- dispatcher 在实际恢复 HP 后才抛错时，以生命事实为准，不能错误退款并把已复活玩家重新标死。
- respawn 未生效时只经 `ItemUtil.singleAcquire` 返还本次复活币；无论退款是否抛错，life 都回到 `dead`，不得永久卡在 `reviving`。退款未得到 exact before/after 证明时返回具名错误，设置页提示玩家立即核对存量。
- C# 投影或 socket 发送异常不能越过 AS2 权威事务，不能中断扣币、退款、复活或结算终态。
- 设置页兜底不再“重新拉起旧弹窗”，而是调用同一共享事务；这直接覆盖用户反馈的关卡结束后死亡无法复活问题。

历史追查表明 MovieClip 复用不是本轮新增：旧 XFL 复活也复用当前英雄，但死亡动画 MovieClip 的 `onUnload` 往往顺带清掉 `倒地`，掩盖了显式 rearm 缺失；换图则会从模板重建单位，所以玩家观察到换图后恢复。2026-08-27 的 `32ae67a1c57` 把 `StageRunSession/C# HUD` 复活路由稳定为不换图的同实例路径，却没有同时建立上述 alive baseline；`_killed` 未显式复位又是更早即存在的缺口。修复因此落在唯一 respawn 生命周期，而不是给各技能逐个加旁路。

## 5. 返回基地与奖励一次性语义

所有 `_root.返回基地` 调用先执行 `StageRunSession.onReturnBaseStarted()`：

关卡 XML loader 不再在预载阶段直接覆盖 `_root.关卡可获得奖励品` 与场景掉落目录。`StageManager` 按 exact reservation 保存 staging；loader 失败、abort、supersede 或迟到回调只丢弃该 token 的 staging。首次 gameplay init 才提交，且先执行 `ItemObtainIndex.updateStageDrops`，成功后再替换奖励数组；若 drop 更新抛错，旧场景两份权威均保持不变并走 canonical failure return，避免“地图没切成、奖励表先被下一关污染”。空奖励数组也按同一事务提交。

1. 活跃关卡按撤离冻结 outcome；
2. 胜利才读取 `_root.关卡可获得奖励品`，失败/撤离生成空奖励 inventory；
3. 一次性创建 4 列、8–64 格 `ArrayInventory` 和只读行动报告；
4. 冻结成功后才允许淡出、gameworld cleanup 与 `StageManager.clear()`；
5. 基地 `SceneReady` 后才把 inventory 交给 `LootContainerService.beginStageSettlement()`。

同一轮 `_returnRequested=true` 后的重复返回只作幂等确认。即使奖励已经 `claimed/abandoned` 且冻结引用已释放，也绝不能再次随机化该轮奖励。

奖励表非法行、未知物品、AVM1 `random()` 超过有符号 32 位跨度、超过 64 个奖励槽或 `BaseItem` 创建失败都 fail closed，并以 `rewardRollOmissions` 在报告中披露；不把遗漏项伪装成玩家已经获得。

历史发布的“前往交付”使用 `return_deliverable` 意图（本轮候选已撤销，见 §0E），但不允许 C# 把 `hotspotId` 带回 AS2。AS2 在点击时先确认当前确有 `returnNavigable` 目标，再进入与“回基地”完全相同的冻结、转场和 Web 奖励流程；只有奖励到达 `claimed / abandoned / error`、Panel exact visual close 已完成且 `_webPanelPauseLease` 已释放后，`StageRunSession` 才重新解析此刻仍已完成的任务并调用 `MapPanelService.navigateToHotspot`。普通关闭形成 `LOOT_SUSPENDED` 时保留意图但不跳转，之后恢复领取并终结才继续；重复 close 证明不得重放导航。这样交付捷径不会绕过奖励权威，也不会在战斗场景或可见 Web 之下抢先切图。

## 6. Web 双栏工作台

关卡结算沿用 `panel=loot` 的现役 exact authority，但 admission 使用独立 `source=stage_settlement`，并额外携带严格报告：

视觉与关卡内原生卡分属两套已有真源：原生卡复用常驻 `NativeHudTheme`；返回基地后的 Web 结算复用 Launcher 首页与 Settings 的黑铁终端语言。`stage_settlement` 根单独挂 terminal skin，直接消费 `tokens.css` 的 `--launcher-* / --dls-* / --term-*` 及 `terminal.css` 的品牌铭牌/切角构件；黑底栅格、扫描线、锈红结构线、DLS 青主操作与骨金数字与启动器/设置保持同源。该 skin 不作用于 `map_chest`、普通库存或其他 Workbench。

- 左栏“行动报告”：在同一纵向滚屏里依次展示关卡、难度、outcome、关卡帧时、总击杀、最多 96 类固定敌人、128 个可换装人形、友军个体损失，以及物资获得/消耗；极端类型数由这一滚屏承接，不再用击杀/物资页签切断上下文；
- 物资记录复用领域提交后的现役物资播报投影，按 gain/loss 展示拾取、奖励、消耗等最多 96 种聚合事实及遗漏计数；断开 Native feed 不影响 `StageRunSession` 本地记录；
- “完整/紧凑”：复用一个 `GridDensityController`，全新偏好默认紧凑并同时作用于左栏敌人/物资卡、右栏奖励格和材料存量；紧凑档保留头像/图标、数量和 tooltip/ARIA 名称，完整档显示名称与明细；玩家选择按既有工作台偏好持久化；
- 敌人头像：有 doll tuple 时复用 `DollBake.renderTupleDataUrl`，并发上限 2、同 tuple promise 缓存；否则复用 `EnemyPortraits` 的 manifest/variant/fallback 链。头像内部不再放敌人名称首字作为 fallback；加载失败只显示中性占位，避免透明画像与文字叠印；
- 右栏在“待领取奖励 / 材料存量”之间切换；材料经只读 `materials` 命令获取 `MaterialArchiveProjector` 投影，默认展示持有项，搜索时可查看零库存；材料页上的 `Ctrl+A` 不得误触发领奖；
- “待领取奖励”中单击或 Enter 领取；`Ctrl+A/全部收取` 使用一次 `claimBatch` 跨 Web→Host→AS2 提交最多 50 个有序 exact lease，AS2 内部沿每件既有可恢复 journal 顺序提交并只在批尾重投影一次，不并发写；容量不足可跳过阻塞项继续领取后续可合并项，其他部分写异常必须进入 exact query reconcile；
- “库存整理”：在同一 Panel 内进入背包 ↔ 战备箱 organizer，可转移或丢弃已有物品，返回后重新查询奖励和材料；该子页明确复用 K 点商城跳入库存时的原始灰黑 `inventory` skin，不继承结算页的 Launcher/Settings 终端 skin；
- 普通关闭：提交 `LOOT_SUSPENDED`，保留同一 inventory，回到基地后由 C# 卡片提供“继续领取”；
- “放弃剩余”：显式确认后提交 `ABANDONED`，不可撤销；
- 全部处理：提交 `CONSUMED`，结束该轮结算。

地图箱 `source=map_chest` 的 8 键 admission、场景 anchor、拖拽/双击语义和关闭恢复合同保持原样；只有 `stage_settlement` 可使用 anchorless suspend 和材料只读命令。

## 7. 当前限制

- 待领奖励现以 `_saveExt.stageSettlement.v=1` 保存冻结 manifest、remaining manifest 与有界 receipt journal，并在读档后重建 AS2 authority；自动夹具已覆盖进程内重启模型和回包丢失窗口。真实产品仍未完成“领取一部分 → 杀进程/重启 → 继续领取 → 再重启核对资产”的标准入口旅程，因此当前只能声称持久化机制已实现并通过 focused gate，不能称 `standard_entry_verified`。
- 当前危险操作是一次性放弃所有剩余奖励，不提供逐奖励放弃；“全部收取”会先用单批请求收走所有可接收项，因此危险操作通常只作用于无法领取的剩余项。单批上限为 50，超过时由 Web 在上一批得到精确权威投影后再发下一批。
- 自动头像 harness 使用受控资源和浏览器环境；真实敌人 manifest、纸娃娃组合的构图与低分辨率可读性仍需人类验收。
- 32px 共用状态槽消除了独立结算卡对中央/底部立绘的遮挡面；真实关卡仍须覆盖窗口化、全屏、不同 DPI、按钮点击与普通任务播报恢复，不能把离屏位图视为最终验收。

## 8. 验证与发布门

当前自动证据包括（顶部增量段为本次 fresh 真值，以下历史数值不再作为当前工作树证据）：

- AS2 map/loot/stage focused：`496/496`，其中 Loot `154/154`、Planner `9/9`、StageRunSession `333/333`；Settings `46/46`。两条 runner 均为 Compiler `0/0`、32K retry `0`。
- asLoader 精确 publish：Compiler `0/0`，`scripts/asLoader.swf` 为 `1,179,458 bytes`、SHA-256 `04A0445EEF6F40EB079ED610D2F03F66E295B59C4A40983585DFD37FA8023451`；函数近墙门 `10,549` 项、最大 `50,069B < 60,000B`。FFDec `21.1.1` 导出 `621` 个脚本并以退出码 `0` 完成。
- 相关 Host focused：`143/143`；布局 focused：`42/42`；Launcher 全量在 exact SDK `10.0.300` 下为 `4346 pass + 3 explicit opt-in skip / 4349 total`。
- Web：Map `51/51`、Stage Select `55/55`、Tasks `63/63`、Settings `18/18`、panel contracts `68/68`；协议注册表为 `5` 个 domain / `31` 条 command、零错误。

自动门只证明当前源码、mock browser 和 Flash focused 闭环。2026-08-29 增量已经在 fresh isolated candidate 完成以下真人窄矩阵；任何一项失败都应回退到 `HUMAN_REVALIDATION_REQUIRED / NOT_DEPLOYED`：

1. 从基地地图选普通关卡：单击一次即关闭 Web 并露出战斗；不得出现 timeout、不得靠反复点击或再按叉才看见已启动的关卡。返回后再选第二关，不能遗留 busy/pending；可达时再覆盖任务/竞技场直达。
2. 同一张图内死亡并复活：普攻与数个普通技能立即可用，不能只有小跳；不换图再死亡/复活一次，建议连续 3 轮，死亡/复活 UI 各出现一次且复活币每轮只扣一次。
3. 分别记录设置页复活、NativeHud 复活、设置页返回基地与 NativeHud 返回基地从点击到画面可见动作的时间；把 intent/ACK/scene-ready 日志与体感对齐，未取证前不归因为电脑、网络或笼统“延迟高”。
4. 关闭/转场期间切到 QQ 或浏览器，CF7 不得抢回焦点；Stage Select 关闭发送失败时面板必须保留、显示 `send_failed` 并可重试。
5. 从地图、NativeHud 与设置页分别返回基地：右上战斗决策消失、人物可操作且不能残留战斗 lifecycle；通关有奖励/无奖励两条返回目的地均正确。
6. 战斗中地图可打开阅读，但 `navigate/open_stage_select` 必须显示锁定且零发送；不得再次制造“画面在基地、会话仍在战斗”的裂缝。
7. 本轮自动门已经覆盖 exact abort、loader failure、drop update 抛错、迟到回包与 malformed callId；人工无需刻意破坏文件，只需保留出现异常时的 `launcher.log` 与复现视频。

维护者已确认上述 1–7 项功能路径均有效。该轮额外发现的唯一问题是 `复活×2.1万` 在旧候选中换行越界；布局修正版随后完成复活文案单行居中、不裁切/重叠，以及“复活”“回基地”点击区域与可见按钮一致的真人复验。其 exact Core 已完成正式发布，当前准确状态为 `HUMAN_ACCEPTANCE_PASSED / promoted`；部署后只补了 supply-chain、根 bootstrap 与远端 Audit 证据，没有重跑业务旅程，不称本功能业务 `standard_entry_verified`。

既有 A3 完整功能矩阵及已发布结论仍作为历史基线，不代签上述增量。A3 隔离候选 Core SHA-256 `5B010C6040A5E80E1E8923FD02D6B632AB2D309511F8C6A54BA7D78B7516314F`、build identity `03F9825C2A2A248C73A7FA6FFB4E6C4305D49C4F97BD9E6042747B9BC5A0F5AA`、payload closure `5DA2B3053BF70EFCDCE74A503C33098774F9026AAD6E2D1F555C1A9EC5181D07`。

A3 在人工验收时达到 `e2e_verified / NOT_DEPLOYED`；其 exact Core SHA-256 `5B010C6040A5E80E1E8923FD02D6B632AB2D309511F8C6A54BA7D78B7516314F` 随后由 release source `732898b8aa1308cf820976324f47bba97f654e41`、不可变 tag `runtime-build-v2/20260827-stage-outcome-settlement-v2`、release tree `d498236a3ac06294f0c871dba73302bb24bc398e` 与 request `CB8268D83DB35DF3BC7D22587822F279C29A93CD12A15B1F10DF14759B000991` 进入正式列车。39/39 production receipt SHA-256 为 `977B2B2A7466C307198438C1F8362CE9ED06F3415977F664CB4E402B4192A181`；本地 X509 与 GitHub Hosted OIDC/Sigstore run `33070890481` 对 identity `03F9825C2A2A248C73A7FA6FFB4E6C4305D49C4F97BD9E6042747B9BC5A0F5AA`、closure `5DA2B3053BF70EFCDCE74A503C33098774F9026AAD6E2D1F555C1A9EC5181D07` 达成双签共识。deployment commit `339b15694d631d483736880c0dfd44429f6926a3` 已推送，post-promotion Audit run `33071572650` 明确输出 `state=promoted`、`deploymentChanged=true`。

无 candidate selector 的 `automation/start.ps1` 随后确认正式 Core、identity/closure 与 bus ready，并以 exact Guardian PID 正常关闭；本轮新增 Flash 与 WebView2 子进程、`launcher_ports.json` 均无残留。该次没有选择存档，预热在 45 秒 deadline 后以 Flash code 0 自行回收，未出现 fresh `bootstrap_reveal_ready`，也没有重跑复活、胜负、交付或奖励领取业务。因此准确状态是关卡结果与基地结算 `HUMAN_ACCEPTANCE_PASSED / promoted`；正式入口仅有身份、总线和正常退出的窄证据，不补写 `standard_entry_verified`。
