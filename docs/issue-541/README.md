# #541 萨姆武器二期

工单：`CFN-541-SAM4-BEHAVIOR-CLOSURE-PRO-R0R6`，续单 `CFN-541-SAM4-PRO-R7`。关联 [原工作单](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/541#issuecomment-7956924066)与 [R7 返工单](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/541#issuecomment-7979608693)。实施记录见 [PR #550](https://github.com/FlashNightModReborn/CrazyFlashNight/pull/550)。

## 维护者试玩通过的版本

2026-12-23，维护者确认 SBC B 版与 XL2 死亡激光 50 ms 的[隔离候选试玩通过](LOCAL_RESULTS.md)。旧版执行证据见 [R7](R7.md)，下方 R0–R6 的数字与未运行项保留当时的口径。下列数值供复现本次试玩，作者仍可调整配方、档位与节拍。

- **SBC 大炮**　沿用作者 [4576278a](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/4576278a505d8992fdd4ef69c92ef6c310f753dc) 的落地和制动方式。局部直径 149，判定区域 136 × 136。发射时根据身高锁定根缩放，滚行时球心离地一个可见半径。平射三档在第 15 步落地，无阻挡时分别在第 41、47、44 步到达 400、900、1,500 像素。有效直击先扣 40 韧性，不能穿透则引爆。保留目标去重、穿透预算、单次爆炸、声音清理和火衣预算。
- **XL2 死亡激光枪**　脉冲默认 100 ms，按 Q 切到死亡激光后，当前装备在标准射击通道中将基础间隔乘以 0.5。可通过 `rayIntervalScale` 调整比例，仍应用射速增减益。30 Hz 下默认光束持续射击交替间隔 2、1 帧。切换不能提前解除前一发冷却，成功才扣弹，每束最多两发，余一发仍可射击。普通 XL2 不切换。
- **证据范围**　对照同一站位的命中、落地、滚行、耗弹及换装，执行办法见 [本地验收](NATIVE_HANDOFF.md)。连续音画专项、性能与正式版本回执仍单独记录。旧 Cfx 入口保持退役。

## R0–R7 施工记录

**结论：采用现役正式权威修复事务、局部有界组件承接表现、补回实际资产真源。已经施工生产 AS2、XFL、WAV、模块目录和自动门；生产 SWF 一个也未修改。云端证据可以审阅，原生发布及八武器音画验收仍为 NOT_RUN，不能合入后直接当作已验收发布包。**

R0 冻结 main：`18750bf6eb399d6aa5d4b982e82d984c2e31c8ec`，tree：`4dce0df9b2f36ca5355e6ea0d7c62342269c5a84`，历史工具和关键 blob 见 [freeze.json](evidence/freeze.json)。R7 已无覆盖集成领取 main `2065e89fcb9cc604909cf5cbd7c1443b0edd8b40`；新冻结见 [r7-freeze.json](evidence/r7-freeze.json)。仍使用 `codex/cfn-541-sam4-behavior-20261223`。日期按 Asia/Shanghai 为 2026-12-23。

## 1. 独立性与证据等级

主代理首次取得完整工单时工具展开了折叠先验，因此**不宣称主代理完成了盲评**。随后先由未继承会话、未读源码/历史/异构轨迹的独立代理落盘六类竞争解释，再展开取证与方法体反证；原文 [R0-independent.md](R0-independent.md)，首次落盘为 2026-12-22 16:15:51 UTC。没有事后改写这份预登记来迁就结论。

H1 生命周期遗漏、H2 资产错配、H3 双权威干扰均找到具体证据；H4 实际运行包身份仍需本地加载回执；H5 找到重绘/调用成本的源码差异，原生帧时尚未测；H6 在 SBC 碰撞与火衣近似上仍需维护者签收。六类解释可以同时成立，不能将整个问题归结为“旧补丁必须删”或“正式治理全部错误”。

本目录区分四种证明能力：源码/真实方法体回放、SWF/XFL 静态取证、原生 AVM1、实际音画与性能。前两者已经执行；后两者逐项 NOT_RUN。旧 #462 的历史原生记录不计入本次成绩。ChatGPT/Gemini逐项成立、收窄与推翻记录见 [priors-review.md](priors-review.md)。

## 2. 八个真实物品与权威

物品 ID 是 `itemDataDict[name]` 的精确字符串，没有另行猜测数值 ID。XML、参数、init/cycle/skill 见 [items.json](evidence/items.json)。

| 实际 item ID | 本次实际生产路径与修改 | 原生重点 |
|---|---|---|
| XPML21 火箭发射器 | 正式装备/射击、唯一尾迹，恢复枪壳挂点 | 握持、枪口、爆炸与尾焰 |
| XPML21 制导火箭发射器 | 原子战技→正式逐发 cast→标准 sender/receipt | 五发、MP/CD、切枪与逐发姿态 |
| A-24 毁灭者 | 三槽统一 GLB prepare/commit，标准斩杀与穿透权威 | 0/3/5/8/12、插件、失败创建与回弹 |
| XL2 激光枪 | 正式100ms/双管/热量/声音序列，局部显示层 | 末弹、移动、起手/loop/尾音 |
| XL2 死亡激光枪 | 同一控制器、RayVfxManager及正式renderer/fallback | 前景、非目标prism、枪口动画 |
| SBC 大炮 | 现役三档状态机、独立弹体/伤害、局部音频/火衣/收枪 | 碰撞40与136冲突、蓄力/滚行/背负 |
| 混沌使者 | 独立炮台启动保留，缺失美术真源补回 | 部署/回收、F/HUD、44px图标 |
| 王国毁灭者 | 同上；不改 #535/#539 玩法权威 | 同上及导弹表现 |

## 3. 关键裁决：保留行为，不继承错误执行权

| 争议 | 实际执行/取证结果 | 本候选裁决 |
|---|---|---|
| XPML `q=1` 是否重复齐射 | 四历史锚点总数仍为5；旧wrapper使首发姿态/RNG多一次，6次而非5次 | 否定“重复五发”；移除首发二次改写，保留正式逐发与±4° |
| A-24 8%是否必须运行时兜底 | 旧方法将合法0/3/5抬为8；现役XML8和插件链本身有效 | 保留XML8，允许显式0及标准属性值；移除硬下限 |
| SBC 应否回退到 #462 只松开发射 | `7dec25f1` 已在正式架构实现满蓄自动发射、持键重蓄及分档穿透 | 保留合法演进，推翻将早期 #462 全部行为冻结为不变量的路线 |
| XL2 50ms是否要迁回 | legacy attach要求不存在的 `ref.fire`，当前正常入口未达 | 保留100ms；不将失活分支复活成策划改动 |
| 死亡激光是否仅缺美术 | 真实旧wrapper捕获非XL2绿色prism及projection关闭请求，2次捕获/0次正式spawn | 恢复正式renderer及fallback，按确切消费者恢复一次作者枪口动画 |
| 尾迹是否各自幂等即可 | 同一XPML弹体同时得到两owner、两火焰MC、10火焰层 | 正式factory单一bind，删除第二条全局factory包装 |
| SBC 重复命中只是视觉差 | 同目标 stage2/1200 旧路两次各扣1800，正式第二次0；旧路额外600只确认入队 | 维持正式目标账本/伤害权威；不把入队伪称已扣血 |
| SWF变更能否由现有XFL复现 | 四枪壳placement不同；两炮台四导出缺源；专用PCM无标准真源 | 真正改生成器/XFL，恢复炮台闭合依赖，提取精确PCM |

独立方法体、故障注入和反例详见 [transactions.md](transactions.md)、[rendering.md](rendering.md)、[sbc.md](sbc.md)。八类旧代码在冻结基线是 **176个方法**，不是沿用175的旧分母；[behavior-decisions.json](behavior-decisions.json) 给出31组映射、3个新增方法与2个已消失方法，未映射0。历史裁决原文件没有被改写。

### 事务补洞

XPML的公开bool仍遵从现役上层协议，表示资源/CD事务接受；`lastSalvoReceipt` 单独记录实际发射数、终止原因和MP归属。库存API明确返回成功之后，即使零发也不谎报“弹体已创建”，不通过返回false让上层漏扣已接受的共享CD。若库存实际写入后listener抛错，现役API无法确认原子结果：候选记录 `resourceOutcome=unknown`、`resourceCommitted=false`，bool=false且不发WeaponSkill，可能已经扣弹；没有声称解决这一既有确认边界，也不会自动退款或重提。库存调用后角色incarnation已换时，旧栈不得扣后继MP或刷新其UI。

A-24三槽统一回执，XL2防重复commit，XPML同binding init幂等/晚到回调隔离。新增反例进一步证明共享ShootCore的sender异常会卡住cadence busy；本候选在两个发射入口捕获异常、收口cadence并重抛，WeaponFireCore根据实际创建回执决定是否提交，再按既有 `roundCost/perRound` 规则一次付费/commit并保留原异常。普通无receipt路径维持原扣费合同。此共享改动有直接生产反例和三槽/两XL2形态矩阵，不是顺带重构公共teardown。

### 表现与空间

只新增三个具体协作者：`Sam4DisplayLayer`、`Sam4SbcFlameVisual`、`Sam4SbcSoundVoice`。没有新增通用武器框架。显示层使用现役WorldDepthSpace正式预约，可选普通MC弹型仅在原区域为世界直接子节点且identity transform时选择Overlay；其余回原区域并计数。XPML单位弹不搬迁。R7 将原三弹种名字链改为当前弹型数据中的可选显示资格，普通创建只判断布尔值，未新增普通弹常驻对象或第二驱动。

SBC火衣复用弹体有效帧tick，限制8个活跃动态火衣、每帧2个冷构建，三种缓存轮廓替代每帧重画，预算不足保留作者静态壳。声音按装备/弹体owner创建本地Sound，只有活跃时订阅暂停，无全局声音轮询。保留炮台独立既有兼容启动；没有因Cfx前缀误删它，也不把它的既有watchdog冒称全局已消失。

## 4. 架构净收益与拒绝方案

| 方案 | 评价 |
|---|---|
| 仅删八类/让CI转绿 | 否决：丢动态表现、专用声音、四枪壳实装差异，缺源仍存在 |
| 正式权威补洞 + 局部有界表现 | 采用：资源、伤害、factory、renderer各归原权威；少量明确owner组件补不足 |
| 原样搬2344行SBC补丁或继续全局捕获 | 否决：双轨、颜色冒认、重复命中、独立时基/扫描仍存在 |
| 全局前景/Host/仿射弹体迁移 | 本单NO-GO：原生证据不足、跨专项成本大；留局部回退和独立验收 |

八个Sam4全局安装类及其启动消费者、包目录已退役；两炮台入口保留并去掉对旧salvo hook的修补。SBC状态机、运动、伤害、姿态、声音、火衣各有具体owner，未把多个领域塞进一个新控制器。实际方法体计数：恢复版火衣100帧96,900次向量绘制调用，候选暖机相同窗口0次；这不是FP20帧时提升百分比。共享异常边界和新路径的真实AVM1成本仍必须测。

## 5. 资产、发布门与未解析分母

[assets.md](assets.md) 记录五个载体及源/产物关系，四枪壳矩阵、炮台矢量闭合恢复、精确PCM、音频装配和原生差异。完整取证索引见 [inventory-summary.json](evidence/inventory-summary.json)。历史SWF原始sprite/引用ID结构差不等于视觉差；things/things0的461/234条恢复结构变化没有被偷换成461/234项行为已验收。

本次迁移按 **三模块 + Antigravity + things** 原子验收。候选的 `charge.swf` 仍按冻结SHA隔离保留；生产源码没有其加载消费者，新的声音由WAV/XFL生成。D8要求播放/停止/暂停和听感证明完成后才能删除旧载体。R7 将一次性退役回执与日常来源合同分离：作者以后完整重编可形成新版本证据，不再永久被旧五产物hash绑定；本轮仍未物理删除载体。

发布负控覆盖旧源、catalog、全局sender/factory/伤害复活、XFL隐蔽加载、声音停止假签收、空验收矩阵、产物hash替换、重复Include和媒体断链。实际旧SWF仍包含旧类且缺新声音/类，`check-native-artifacts.py` 应当返回 **BLOCKED**。source-only PASS不允许提升它们为新产物。

### 必须签收的原生阻断

| 阻断 | 当前选择 | 不通过时处理 |
|---|---|---|
| SBC碰撞区40×40 vs恢复包136×136 | 当前配方40仅为待比较候选，作者尚未选择 | 同源临时A/B固定表现/轨迹/目标/爆炸，比较接触后再单独比较爆炸；选定后改单一配方 |
| Overlay与前景、同路径MC身份、仿射回退 | 有界identity-plane挂载 | 局部禁用/修正显示选择，不改全局子弹区域 |
| 火衣缓存近似、背负与四枪壳握持 | 生产候选已施工 | 人工对照连续视频，必要时调整局部缓存/变换；不能恢复全局补丁 |
| CS6资产重编、Sound.attachSound/stop/pause与听感 | 真源已齐，原生未运行 | 保持carrier隔离、禁止发布，不静默回退旧loader |
| 八武器玩法/音画与实际帧时 | 全部NOT_RUN | 按 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md) 完成，失败不得修改验收阈值追绿 |

## 6. R0–R6 / D1–D9 完成口径

| 阶段 | 云端结果 | 本地剩余 |
|---|---|---|
| R0 | 冻结、独立六假说和顺序瑕疵披露，基线22PASS/3FAIL落盘 | 实际玩家加载包身份 |
| R1 | 176方法/八物品/五载体静态差分、恢复提交与中间提交分离、缺源恢复 | 未解析结构变化的原生保真 |
| R2 | 三路线比较，真实历史方法体、反例、刻意变异 | 空间/音频/碰撞主观及原生裁决 |
| R3 | 实际事务、数值、身份、异常清理候选 | fresh CS6和FP20运行 |
| R4 | 实际显示/火衣/声音/姿态/XFL/WAV施工 | 八武器连续音画、前景与碰撞 |
| R5 | 八类退役、目录生成、旧25门及新增门、发布强阻断 | 成套五产物验收后载体物理退役 |
| R6 | 原生夹具/runner/精确命令、计数证据、交接与原子回退 | 原生性能与运行验收全部NOT_RUN |

D1/D5的主观保真与碰撞冲突明确阻断；D2/D3由正式事务/数据/伤害和真实方法体反例约束；D4采用安装/单位/世界/发射owner，MC同名身份及unload/GC留原生；D6保持 #535/#539 入口与炮台行为；D7报告结构成本不伪报FPS；D8真源和源门已施工、原生闭包未签；D9保留基线失败、负控、未解析项及完整回退。

## 7. 复跑与证据

完整命令与依赖见 [tools/issue541/README.md](../../tools/issue541/README.md)。主入口：

```sh
python tools/issue541/run-cloud-checks.py --output tmp/issue541-final
python tools/issue541/run-cloud-checks.py --candidate-only --output tmp/issue541-ci
python tools/issue541/check-native-artifacts.py
```

第一条执行历史+候选差分，第二条对应浅克隆CI；第三条未显式选择本轮真实原生回执时非零BLOCKED，单独存证，不把它当作源门失败。`evidence/cloud-final.summary.json`、`cloud-candidate.summary.json` 和 `baseline.summary.json` 是 R0–R6 对应版本的回执，不能代签 R7 新基线。R7 回执独立归档。不同suite可能回放相同方法，不将全部断言简单相加冒充独立覆盖。

合入、原生发布、载体退役与主单关闭由维护者在门槛满足后裁决。本候选只创建Draft PR，不合入、不发布、不更改真实存档。
