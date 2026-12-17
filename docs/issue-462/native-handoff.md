# #462 本地标准发布与验收交接

此文保留云端移交时的基线和复测步骤。本地实测以 [#462 的最新回执](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/462) 为准。重建候选时使用标准 CS6 流程。

## 1. 接单与身份

冻结基线 `2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95`，tree `fb7fc94e18a54046b9392b39b21d3c1840e874b1`。领取完整 `codex/cfn-462-pro-r0r6` 候选及 #462 回填的 SHA / tree。核对当前 main 是否新增同路径作者改动；如已前进，先融合真源并重跑源门，不能用冻结旧文件覆盖新工作。

检查现役 AGENTS / 编译规范、工作树改动归属、机器 lease 与队列。正常脚本负责机器全局 mutex / bounded wait / cfg 与 TestLoader scratch 备份恢复；不要手改 lease、删除他人 marker、切换未授权的脏文档，或同时对多个工作树驱动同一 CS6。排队超时是可记录阻断，不是绕过锁的理由。

建议单一候选检出，逐逻辑暂存，不因本单重复创建无必要的工作树。原生回执须记录候选提交、融合后的 main、源输入 hash、机器 / 工具链身份、命令、起止时间、fresh 编译诊断 / trace 与输出 SHA256。

## 2. 源码与发布输入复核

使用与 CI 一致的 Python 环境，安装 `fonttools==4.61.1` 和 `lxml==6.1.1`。在仓库根依次执行下列命令，失败时先核查相关输入。

```powershell
python tools/build-asloader-modules.py
python tools/build-asloader-modules.py --check
node tools/assemble-collapsed-frame.js --check
node tools/check-bom.js --compile-scope
python tools/sam4-weapons-assets/build.py --check
python tools/issue462/run-cloud-checks.py --output tmp/issue462-local-source
```

完整模式需要冻结 Git 对象；若浅克隆尚无历史对象，补取该对象，或明确用 `--candidate-only` 并附本单已交付的历史负控证据。不得把缺历史对象改写成候选通过。

### 精确发布闭包

| 输入 / 权威 | 输出 / 同批动作 | 必须性 |
|---|---|---|
| `scripts/asLoaderBootstrap/asLoaderBootstrap.xfl` | `scripts/asLoader.swf` | 三包统一入口一起处理，resident RSL 与当前 ownership 一致 |
| `scripts/asLoaderShared/asLoaderShared.xfl` | `scripts/asLoaderShared.swf` | 两个表现消费者与共同依赖 |
| `scripts/asLoader/asLoader.xfl` | `scripts/asLoaderLogic.swf` | 三控制器、SBC 弹体 / 伤害 / 队列接缝、Cfx 退役 |
| `flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl` | `flashswf/arts/new/Antigravity专用素材.swf` | SBC 弹体首帧与唯一爆炸真源改变，不能只编 loader |
| `data/items/bullets_cases.xml` | 配套数据 | XL2 死亡激光射线可见回退（一个 config 的三个表现字段）；保留 main 的“常规穿甲弹”等显示名 |
| `tools/asloader-modules.json` / 正式生成器 | module roots、exclude、完整 fresh artifact-set 回执 | 不留八个 Cfx 符号 / 陈旧 type mirror |
| `sounds/cfx/charge.swf` | 随候选删除 | 旧二进制注入音源无正式消费者；不得作为当前声音依赖复活 |

`CRAZYFLASHER7MercenaryEmpire.swf`、`flashswf/arts/things-new.swf`、`flashswf/arts/things0.swf` 的 source / RSL / linkage 拓扑没有本单修改，不因本单强制重编；仍需同套产物的 ownership 检查及标准游戏加载验证。所有 18 个 Sam4 导出名保持，六份 SVG 未改。当前 `launcher/` 和 `sounds/export/武器/` 没有新二进制 / ABI / 文件名改动，不要求发布新 Runtime。声音按现有 WAV 文件名（含扩展名）解析。

## 3. 正式 CS6 构建顺序

先检查三包计划，再按一套发布。下面命令只在获授权本机执行；`PlanOnly` 也应遵守现役宿主约束。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -PlanOnly -LockWaitSeconds 300
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull -TimeoutSeconds 900 -LockWaitSeconds 300
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target 'flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl' -PublishOnly -VerifySwf 'flashswf/arts/new/Antigravity专用素材.swf' -TimeoutSeconds 900 -LockWaitSeconds 300
```

必须为每个目标保留 fresh **0 error / 0 warning、retry32K=0**、产物更新时间与 SHA256、三包 artifact-set 回执及 Antigravity 的源 / 产物对账。文档或旧 stdout 不能替代本次编译日志。若 32 KiB 分支 / 函数问题出现，回到 AS2 真源拆分；不制作 jump island、手改 SWF 或跳过门。

构建完成后按现役工具运行：

```powershell
node tools/swf-function-sizes.js scripts/asLoader.swf --max 60000 --top 15
node tools/swf-function-sizes.js scripts/asLoaderShared.swf --max 60000 --top 15
node tools/swf-function-sizes.js scripts/asLoaderLogic.swf --max 60000 --top 15
node tools/swf-function-sizes.js 'flashswf/arts/new/Antigravity专用素材.swf' --max 60000 --top 15
node tools/audit-as2-class-embedding.js --json
node tools/check-as2-inheritance-order.js --modules
Get-FileHash scripts/asLoader.swf,scripts/asLoaderShared.swf,scripts/asLoaderLogic.swf,'flashswf/arts/new/Antigravity专用素材.swf',data/items/bullets_cases.xml -Algorithm SHA256
```

函数 60,000 字节检查是独立的宽门，不能替代 compiler 的 32 KiB 分支零重试要求。若其他产物 ownership 门暴露与当前 main 不匹配的旧二进制，按真实 source owner 完成闭包，不删除 catalog 伪装通过。本候选只有源码时，既有 artifact CI 可能阻断；新增源 CI 不覆盖该门。

## 4. 原生专项与相邻回归

先运行已接好五套测试的统一入口，不手写临时 TestLoader 或使用 `-SkipCompile` 冒充 fresh：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-sam4-weapons-tests.ps1 -TimeoutSeconds 900
```

该 runner 必须得到本次 trace 中五条各自 `0 failed` 的汇总：`Sam4WeaponsTest`、`Sam4SbcCannonTest`、`Sam4Xl2Test`、`Sam4A24Test`、`Sam4ProjectileTrailTest`。本轮 Node 对测试类源代码的回放仅作源门，不是这一步的结果。runner 使用现役机器 lease / 有界等待，默认 300 秒；环境已有更严格等待策略时沿用，不绕锁。

再顺序执行受影响相邻合同的现役 runner，保留每项 fresh 诊断 / trace：

| 影响面 | 现役脚本（仓库 `scripts/` 下） |
|---|---|
| 有效帧 / pause / 调度取消 | `run-fire-cadence-timer-tests.ps1`、`run-enemy-pause-tests.ps1`、`run-scheduler-boundary-tests.ps1` |
| 射击事务 / 弹药 / 换弹 / 主副枪 | `run-shoot-reload-cadence-tests.ps1`、`run-weapon-ammo-tests.ps1`、`run-enemy-dual-gun-tests.ps1`、`run-managed-longgun-tests.ps1` |
| 装备退役 | `run-equipment-lifecycle-policy-tests.ps1` |
| 碰撞 / 穿刺 / 射线表现 | `run-pierce-bullet-tests.ps1`、`run-half-pierce-tests.ps1`、`run-ray-visual-tests.ps1`、`run-ray-rate-tests.ps1`、`run-ray-scan-geometry-tests.ps1` |

不要同时抢宿主。若某个 runner 在接单时已演进，先依据最新 main 核对其入口和预期，不把改名猜成通过。云端已记录的三个旧 Node 夹具失败见 [existing-test-boundaries](evidence/existing-test-boundaries/summary.json)；原生若也失败，按实际原因记录，不能援引“云端夹具问题”一概忽略。

## 5. 标准游戏入口矩阵

必须由正常游戏启动 / 存档 / 装备 / 射击链进入。专项 TestLoader 成功后仍需要以下验收；不能只手动 new 控制器或直接调用 flush / hit 代替。

### 装备、角色与基线

准备 `XPML21 火箭发射器`、`XPML21 制导火箭发射器`、`A-24 毁灭者`、`XL2 激光枪`、`XL2 死亡激光枪`、`SBC 大炮`。使用同存档 / 关卡 / 帧率 / 装备强化 / 插件 / 敌人配置记录基线与候选。按现役 #399 商店 / 铁枪核心升级路径获得升级型号；可使用项目已有开发测试入口，但不得修改经济规则充当正式流程证据。

覆盖主角长枪、佣兵长枪与已支持的双手借用槽。双持不应取得主手 XPML 主动战技，SBC 借用槽仍遵从正式 stage1 边界；不因测试要求扩展未支持能力。至少选择空旷 / 障碍 / 密集敌人与可触发演出、暂停、换图的场景。

| 场景与操作 | 必须观察的合同 |
|---|---|
| 冷启动；反复装备 / 卸下四系，再重开存档 | 六项初始化各一次；装备自有 binding / 订阅 / 任务归零，已发攻击按自身生命周期收尾，效果空闲退 frame 订阅、换图清场；不激活 CfxBoot，不叠第二套 Hook |
| XPML 满弹、少弹有一包备用弹、少弹无包、空弹、不同弹匣容量、佣兵同时施放 | 一次弹药 / MP 结算；正常 `[0,4,8,11,15]` 有效帧序列；逐发目标 / 当前姿态后枪口 / ±4°；两单位独立 |
| XPML 首发后切枪、死亡、倒地、换弹、进入演出、过图 | 后续不发，费用不退款；旧 callback 不访问新装备 / 新世界 |
| A-24 扣除本次普通伤害后的剩余 HP 79 / 80 / 81 对最大 1000，单独斩杀 / KM 插件 / 基础斩杀 | 严格低于阈值才斩杀；例如普通伤害固定 50 时，初始设 129 / 130 / 131；基础斩杀参与时按总阈值调整靶值；插件 max 不重复，双持各槽来源正确，显式 0 生效 |
| A-24 / SBC 盾强度等于与低于 raw power；MISS / dodge / chain、击杀续行 | 原 Execute / Shield 权威，一次盾消耗；SBC 5% 不被强制到 8%；普通弹不受影响 |
| XL2 普通双管，左右 / 上下 / 移动 / 站立姿态连续切换，失败或拒绝发射 | 一次成功才交替 / 增热；枪口及模板失败后复原；尾音 / 清理不影响新实例 |
| XL2 死亡激光余弹 3 / 2 / 1 / 0，默认与增益后周期 | 每发最多 2，最后 1 发仍发、0 发拒绝；默认 100 ms，无强制覆盖增益；无第二条伤害射线 |
| XL2 多目标分帧穿刺、连续两发交错、命中晚于视觉 TTL、移动 / 转向 | 所有合法后续命中都可见；同一次可延长，独立攻击不错误合并；特效缺层 / 池满可见原生回退 |
| XL2 发出后切枪 / 死亡、同名单位重建、过图 | 同世界合法已发攻击的后续段可见回退；旧世界 / 同名新实体不续播旧效果；控制器声音 / pose 正确退役 |
| SBC 三档、仰俯角、左右、空中→落地→滚动、超时 / 地图障碍 | 档位弹道、完整滚行与单一终止；球体旋转 / 接地；每发唯一爆炸，原 XFL vanish 路径 |
| SBC 二 / 三档击中血量 / 护盾不同目标，普通 / 魔法 / 真伤插件 | 主伤害+1/4或1/3冲在一次提交；不重复 reaction / hit / death / drop / XP；真伤不追加冲已列为差异 |
| SBC 同目标反复重叠、闪避后再击中、死亡目标、同名替换、4/8/15及正数插件预算 | 实际命中才占 ledger，一 dispatcher 一次；非法 / 0 配置回档位默认；不是全档四目标上限 |
| SBC 按住 / 松开、满蓄、半自动锁、切枪 / 换弹 / 佣兵 / 借用槽 | 正式三档释放与取消；不恢复无界按住自动放炮；已提交短声段自然收尾，退休后无新段 |
| 两层 pause claim 交错释放；暂停时换图；同 raw frame 重复更新 | 只有最后 claim 释放后有效帧推进；射击、拖尾、光束、滚动、蓄力和新声音不补发洪峰 |
| 非目标 rifle / prism / 普通穿刺 / 爆炸弹与其他 Sam4PierceDetonate 弹 | 原弹药、威力、射速、命中、视觉默认和生命周期不被接缝改变 |

真伤、合并护盾阈值、SBC 0 预算默认、静态火焰 / 枪口耀斑、肩挂 / 自动重蓄裁剪与声段自然结束属于必须签收的差异，不是测试人员自行忽略的“已知问题”。若不可接受，回到相应专用消费者修改，不恢复全局补丁。

## 6. 画面、声音与性能证据

固定 1024×576、FP20、30 fps，记录主机型号 / 同场景 / 同角色 / 同目标数 / 同特效设置。保存连续 trace 与必要视频，说明测量区间、平均 / p95 / 峰值帧时间、活动效果 / task / subscriber 数和峰值内存。可取得有效历史注入产物时只作隔离对照，不把它部署进候选目录。

- 尾焰：0 / 1 / 5 / 32 / 128 弹体，最多 32 焰、96 烟、每有效帧 4 团；新 MC 最高 289，预热后不重绘静态几何；弹体消失后烟有限收尾，空闲无 frame 订阅，换图清空。
- 死亡激光：单 / 多目标与十束压力；池内新增最多 61 MC，控制器另有每装备至多 1 个投影 marker；5,000 帧稳定性；真实 Ground 遮挡、左右枪口、连续束最大延伸及回退线不能消失。
- SBC：三档分别与 128 弹压力，观察接地、滚动减速终点、每弹 ≤24 次灰尘、音源混音和实际碰撞 / 爆炸频次。源执行 128×150 step 终止不等于宿主负载可接受。
- 生命周期：反复装卸、暂停、死亡、同路径重建、换图 / 重开后，无旧 MC / 任务 / 音段触发；适用的模块重载只走正式现役协议。

冻结 main 的失活效果少画了内容，不能凭候选比它慢就否定资源上界，也不能将与它的差异宣传为 FPS 优化。Node VM 微秒数据只反映测试端口，不是原生性能结论。

## 7. 收尾、回退与关闭条件

验收结果附到 #462：精确 candidate / source tree、各产物 SHA256、fresh 0/0与 retry32K、五套专项和相邻回归、标准入口矩阵、表现 / 数值差异签收、性能对照和剩余失败。只有完整产物集合与数据同时通过后，才由维护者决定合并和关闭；云端源门全部通过仍不足关单。

若失败，停止配套投送并保存日志 / 输入 / 产物身份。回退源码候选的完整逻辑提交，恢复匹配的三包 + Antigravity + 数据集合；不要把新 ray 数据、旧 loader、旧 charge.swf 混在一起。需要修改候选时，重复受影响源码门与对应原生闭包，避免宽泛无目的重跑。不能用重新加 `CfxBoot.main` 作为快捷回退。

本单不要求任何 launcher / Runtime v2 正式部署。若真实验证发现必须改宿主，再列明新依赖和具体可审阅改动，依据当时任务授权处理。
