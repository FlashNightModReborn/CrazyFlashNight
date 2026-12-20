# CFN-462-PRO-R0R6：云端候选施工与裁决

**当前验证请看[本地合流与实机记录](LOCAL_RESULTS.md)。** 以下保留云端候选的冻结点、原始裁决及当时的待验项。复测参考[本地交接](native-handoff.md)，最终状态与验收范围以 [#462](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/462) 为准。

- 工单：[CFN-462-PRO-R0R6](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/462#issuecomment-7801081819)。领取记录：[7801311575](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/462#issuecomment-7801311575)。
- 执行冻结 main：`2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95`；tree：`fb7fc94e18a54046b9392b39b21d3c1840e874b1`。
- 候选分支：`codex/cfn-462-pro-r0r6`。最终提交 / tree / PR 以 #462 回填和该分支为准；报告不预填尚不存在的提交身份。
- 最新子弹显示名、六份作者 SVG、现役导出 linkage 与正式武器数据保留。实际改动只涉及四系武器消费者、有限通用接缝、SBC 真源、射线可见回退及必要构建 / 验证闭包。

## 1. 架构结果

八个旧 Cfx 类的 **175 个方法**分为 28 组逐项裁决；完整映射见 [behavior-decisions.md](behavior-decisions.md) 与可校验的 [behavior-decisions.json](behavior-decisions.json)。不是将八个类改名后继续运行。原控制器仍为装备权威，新增四个有现役消费者的窄模块：

| 责任 | 正式归属 | 本次结果 |
|---|---|---|
| XPML21 战技 | `Sam4Xpml21Controller` / `EnhancedCooldownWheel` / `GunLifecycleBinding` | 保留已正式化的 120 ms、±4° 和资源规则；改为单个有效帧任务、模板快照、装备 / 世界 / dispatcher 身份及幂等取消。旧齐射拆分与全局 sender 包装退役。 |
| A-24 斩杀 | 物品数据 → 属性投影 → 弹体 → `ExecuteDamageHandle` / 既有护盾权威 | 8% 已有正式链，无需第二个保底 patch。保留显式 0、插件 max 合并和 SBC 5% 负例；不增加第二次斩杀。 |
| XL2 射击 / 音画 | `Sam4Xl2Controller` 的 prepare / commit / dispose | 成功后推进双管 / 热量 / 声音；独立短枪口；死亡激光耗弹最多 2 发。默认射速继续为正式 100 ms，其他装备 / 增益间隔继续由 ShootCore 决定。 |
| XPML / A-24 尾焰 | 新 `Sam4ProjectileTrail`（shared） | 从 `BulletFactory` 三个明确弹型与 `BulletLifecycle` 安全销毁接入；32 个尾焰、96 团烟、每有效帧最多 4 团新烟，现役池 / 视觉 RNG / EventBus。 |
| XL2 死亡激光表现 | 新 `Sam4DeathRayVisual`（shared） / `RayVfxManager` | 消费真实命中段，10 束静态几何池；Ground 层、同一攻击延长、连续束复用与跨帧持久射线身份隔离。失败走绿色可见原生回退，表现不制造攻击。 |
| SBC 弹体 | 新 `Sam4SbcProjectile`（boot） / 原 `Sam4PierceDetonate` | 弹体自身运动、滚压、目标 ledger、音效 / 尘土和退出；复用正式碰撞队列 / 地图 / vanish，没有全场预测扫描。 |
| SBC 附加冲伤 | 新 `Sam4SbcDamageManager`（boot） | 二 / 三段分别 1/4、1/3 冲伤在同一次 DamageCalculator 提交；BQP 仅增加 SBC 接触前置门，普通弹只经过一次 undefined 检查。 |

删除 `CfxBoot`、六个业务 patch、`CfxSbcDiag` 的源码及活跃 ownership / root / exclude；删除唯一旧消费者已经退役的 `sounds/cfx/charge.swf`。历史源码与注入产物仍可从 Git 精确取证。ownership 从 830 调整为 **826：resident 1 / shared 362 / boot 463**。

没有新增全局战斗 Hook、根 `onEnterFrame` 泵、固定显示深度、wall-clock 驱动、通用伤害注入器或平行暂停权威。无活动目标弹体 / 射线且尾效果结束后，新消费者不持有 frame 驱动；热池的场景清理订阅保留到场景退出。现役 EventBus、对象池、伤害、射击提交和生命周期继续各负其责。

## 2. 对前置探索的独立证伪

### 启动入口：现象成立，机制需分别证明

[history.json](evidence/history.json) 保存历史 / 冻结 loader 的文件 SHA256、root DoAction、类导出及逐方法 / 状态 / Hook 记录。`tools/issue462/audit-history.cjs` 只读 Git 对象，保守解析 AVM1 常量 / 栈指令，不生成 SWF。

- `c0b2748a4a22589760204827cf523fb4f994d877` 的 loader 有额外 **69 字节 root DoAction**，在第 0 帧直接调用 `CfxBoot.main(this)`；八类符号为 20480–20487。SHA256 为 `2fb937e458dfbc7a5dd1f4c43e5b0eb2a79d10d120b42fafb1aaea12d6599077`。
- 冻结 main loader 仍包含八类导出，但 root 仅有裸 `GetVariable / Pop` 引用，没有该启动调用。SHA256 为 `92cb701adc4d8ccc1a49e9fa81ad73849491965eca334cf5a066ce3108510c4a`。
- 这证明具体字节码入口差异；未据此伪造原作者当时的命令行、工具调用日志或本轮编译结果。历史最大函数体 55,201 字节也不是新候选的 AVM1 大小合格证。

### 已有正式实现与旧补丁并非互斥的两个版本

- XPML21 已经正式逐发。直接执行冻结控制器与旧 Cfx wrapper，得到 q=1 重叠、首发姿态重复、异常时根 sender 未恢复；激活整个 CfxBoot 会制造第二套权威。
- 现役 XPML 的确仍有缺陷：暂停恢复有效帧 `[0,1,2,2,3]`、共享模板被后续写入污染、切手枪后仍补发。候选默认有效帧为 `[0,4,8,11,15]`，冻结时钟后不追债补发，取消不退款。
- A-24 的 8% 已从真实 XML 到达正式伤害。旧 factory wrapper 将显式 0 抬回 8 的反例证明它并非必要保障。
- XL2 旧源码 `RAY_INTERVAL_MS=50` 是意图；实际执行冻结正式射击周期并接入旧 patch 后仍为 **0/3/6 帧，即 100 ms**。候选不据注释翻倍射速，也不安装专用 intervalProvider。50 ms 留作独立平衡提案。
- XL2 持久穿刺每帧分批处理目标。仅按“最近一次 shot”接管光束会吞掉前一发的后续命中；本次真实 `processRayBullets → Ray/AABB → DamageCalculator → RayVfxManager` 回归抓到并修正该候选问题。跨视觉 TTL、同世界切枪后的合法旧攻击仍须可见；旧世界 / 同名新实体不能继承旧效果。
- 当前宿主是 C# / 原生 D3D，原生光束在 Flash 纹理之后合成。旧 Unity 注释不构成正确遮挡证据；专用 Flash Ground 层负责目标表现，原生只作为明确可见回退。
- SBC 的旧命中 ledger 在全局 damage 之后才去重，真实重复接触可以先扣两次血再留下一个 seen；候选把去重门放在结算前。旧扫描 / injectHit 也不能视为无需审计的优化。

## 3. 明确裁剪与验收差异

本单授权架构裁剪，但以下差异仍须维护者在本地签收，不能因源测试通过就自动关闭 Issue：

| 差异 | 选择及理由 | 本地验收 |
|---|---|---|
| XL2 的 50 ms 意图 | 不激活；保留实际 100 ms 默认及现役增益权威 | 100 ms、余弹 2 / 1、热量、声音与动作节奏；50 ms 如需要应另作数值裁决 |
| XL2 枪焰与电弧 | 静态池内耀斑 / 三组电弧替代 gunfire MC 抢占与动态重绘；短枪口按现有真源校准 | 左右、上下、站立 / 移动、缩放、双手槽、遮挡及多目标；不能把 Node 几何端口视为像素验收 |
| SBC 肩挂 / 收枪矩阵、长按自动重蓄 / 自动放炮 | 使用正式装扮和三段松键发射，不重引 man 骨架覆盖和半自动旁路 | 体型 / 动作接缝、长按 / 松开、满蓄、换弹、佣兵 / 借用槽的实际操作接受度 |
| SBC 二次冲伤 | 下一帧独立 injectHit 改同次复合结算；一次护盾 / HP / 命中 / 死亡 / 掉落 / 经验。真伤主弹不追加冲分量 | 普通 / 魔法 / 真伤插件、盾强度门槛、斩杀、死亡和反制；接受合并护盾阈值与真伤裁剪 |
| SBC 身体预测扫描 / 额外碾压 | 只使用真实碰撞候选；实际接触仍保留韧性 -40；默认穿刺预算按正式 4 / 8 / 15，合法正数配置保留 | 高低差 / 密集目标 / 闪避 / 同名替换 / 地图障碍；旧 0 或非法预算落回档位默认，不视作无限穿刺 |
| SBC 动态火衣 / 手绘尘土 fallback | 作者三档静态火焰、按实走距离转球；灰尘 1 按距离产生，每弹最多 24 次 | 球体直径约 44 px，接地、方向、滚行和爆炸；不改变碰撞盒尺寸 |
| 音效停止边界 | 原有 WAV linkage 经 SoundEffectManager；宿主无逐 voice stop API，不增加它。取消后不再发新段，已提交有限声段自然结束 | SBC 滚行片段约 0.989 s；暂停 / 切枪 / 卸载听感，禁止宣称即时截断全部声音 |
| 尾烟层与超限降级 | 独立容器位于既有 `gameworld.效果`；超过预算保留作者静态弹体，不增加动态烟 | 与人物 / 场景的叠放、不同特效配置、连续炮火的明显度 |

专项完整说明：[XPML / A-24 / 尾焰](xpml-a24.md)、[XL2 / 死亡激光](xl2-visual.md)、[SBC](sbc.md)。

## 4. 回归与证据边界

整单可重复命令：

```text
python tools/build-asloader-modules.py
python tools/issue462/run-cloud-checks.py --output tmp/issue462-cloud
python tools/issue462/run-cloud-checks.py --candidate-only --output tmp/issue462-candidate
```

默认完整模式读取冻结 Git 对象，执行基线反例和候选正例；浅 checkout 使用 `--candidate-only`，只省略不可取得的历史比较，不省略当前生产行为门。最终原始输出 / 命令 / exit code / log SHA256 / 变更输入 SHA256 分别保存在 [cloud](evidence/cloud/summary.json) 与 [cloud-candidate](evidence/cloud-candidate/summary.json)。每次结果的 `checkoutHead` 与输入 hash 一起标识被测源码，后续证据提交不改变生产输入。

**最终整单完整模式 25/25、candidate-only 模式 25/25，均 0 个失败；nativeExecuted=false。** 关键分项计数如下，计数是对应源合同的断言 / 检查数，不是原生游戏案例数：

| 分项 | 完整模式结果 |
|---|---:|
| 标准装备生产入口 | 133 断言，24 组合 |
| XPML / A-24 | 125 断言 |
| 真实发射链 / 尾焰 | 666 断言 |
| XL2 / 持久射线 / 可见回退 | 277 断言 |
| SBC / 伤害 / XFL 唯一爆炸 | 119 断言 |
| Source adapter 原语 | 12 检查 |
| 退役 / 发布闭包 | 81 检查 |
| 发布闭包负控 | 20 案例：1 接受、19 拒绝 |
| BOM 范围及缺失 / 重复负控 | 19 案例 |
| 模块 API / 退休镜像 | 9 项 |

关键覆盖：

- 真实标准 boot assembly 中两份装备安装脚本 → 真实物品 XML → 正式装备生命周期 / GunLifecycleBinding → 实际控制器：**6 个物品 × 主角长枪、佣兵长枪、佣兵双手槽共 24 组合**。删除安装脚本的负控失败，即使类仍存在。
- XPML 真实有效帧 wheel、资源、根 sender、Factory、Initializer、Lifecycle 和目标 / 枪口；A-24 真实属性与 Execute / Shield；XL2 真实 ShootCore / WeaponFireCore / FireEvent / ammo / BQP 射线和可见回退；SBC 真实 BQP / DamageCalculator / XFL 消失帧。
- 适配器本身有词法作用域、类型擦除、宏、继承 / super 和字段遮蔽独立回归；保留已有 #396 focused / combo / eligibility 与射击周期 timer / consumer 回归。AS2 原方法体在 Node 中执行，显示树、原生事件 / 音频等明确为端口。
- BOM 19 个范围 / 缺失 / 重复 / 非生产夹具反例；模块 API 9 项含退休类型镜像；退役 / 可见回退 / 发布路径 / 五套原生 runner 闭包门。`--check-projects` 用于干净 CI，生成后的完整 `--check` 用于本轮镜像闭包。
- 全 Antigravity XFL 源图检查与 Sam4 生成器检查。基线生成器已有的两处漂移是普通 XPML 0.4 缩放与地狱火箭 mapHitEffect；输入吸收作者真源，不反向覆盖作者改动。最终只改变 SBC 弹体真源输出。
- 新增 `.github/workflows/sam4-source-contract.yml` 执行当前源合同并上传日志；这不替代既有 AS2 产物 ownership 门，也不代表本轮已经观察到远端 Actions 执行。

### 已知旧测试阻断不计通过

[existing-test-boundaries](evidence/existing-test-boundaries/summary.json) 对冻结 Git 原字节与候选工作树执行同三个旧套件，保留原始失败输出。冻结侧子进程只覆读实际请求的 tracked 源码 / fixture / adapter，由 `git show` 提供原字节；路径 / 模块解析保持同检出，输入集合和 Git blob 一致性独立校验，没有改业务或 fixture。两侧分别读取 46 / 9 / 13 个输入，差异仅为本轮两个 adapter，失败签名相同。

它们是既有夹具缺口：`test-execution` 缺世界 parent / eventWorld 端口；`test-firearm-lifecycle` 的路由夹具缺 ComboExecution 包，两侧均 25/26；`fire-cadence/shoot-tests` 缺当前装备绑定结构，两侧均 2/33。三个套件共六次进程均 exit 1，**不计通过**。没有修改正式战斗代码迎合夹具，也没有把失败改为 pass。新的 Sam4 源链覆盖其本单相关真实生产路径；这些旧套件不得在本地报告中笼统称为全部通过。

五套原生测试类已登记，但仍须本地编译执行。云端可回放部分中，XL2 有 67 个可移植断言成立，另 2 个真实 AVM1 同路径 MovieClip 重绑定断言明确超出对象端口能力；保留真实原生断言，不伪造为 69/69。详见 XL2 回执及本地五套 fresh trace 要求。

文档治理命令 `node tools/validate-doc-governance.js --doc-only` 也实际执行，当前唯一阻断为 `.workbuddy/memory/MEMORY.md` 对未入库 `aigis-amon-dot-unpack.md` 的既有链接。已验证该入口及检查器与冻结基线字节相同，缺失目标在冻结树中也不存在；本单新文档未报断链。该全局门保持 exit 1，**不列入 25 个通过门，也不计作通过**；未为消除错误创建空壳笔记或改动无关阿蒙记录。证据见 [doc-governance-boundary.json](evidence/doc-governance-boundary.json) 和原始日志。

### 性能：给结构上界，不伪造 FPS

| 消费者 | 云端可证上界 / 压力 | 原生仍待证 |
|---|---|---|
| XPML | 一次 cast 至多一条有效帧任务；不在恢复帧补发多枚 | 真实事件顺序 / 同路径 MC / 发射和动作 |
| 尾焰 / 尾烟 | 32×6 + 96 + 1 = **289 个新增 MC 上限**；128 弹压力仍受限；预热后无新几何绘制；空闲退订 frame | FP20 帧时间、烟层与画面 |
| 死亡激光 | 池内 10 束 × 6 + 1 = **61 MC**，另有每装备至多 1 个投影 marker；5,000 有效帧不增长，不重画静态几何 | 真实 D3D / Flash 层次、帧时间和各姿态 |
| SBC | 无额外全局帧驱动；128 弹 × 150 step 终止；ledger O(1) 查询，按穿刺预算有界；每弹灰尘 ≤24 | 密集目标碰撞 / 声音混音 / 真实速度和视觉尺寸 |

源 VM 的耗时只是测试环境观测，不换算 FP20 FPS；与失活旧效果相比也不宣称性能提升百分比。

## 5. R0–R6 / D1–D9 回执

| 阶段 | 云端完成项 | 剩余发布验收 |
|---|---|---|
| R0 | 最新 main 冻结；#399 / #430 / #414 / #432 / #451 / #452 契约；八类全部方法 / 状态 / Hook；历史入口、资产 / 音频 / 当前宿主核查 | 历史有效画面 / 声音可取得时同配置对照 |
| R1 | XPML 单任务与事务取消、A-24 去重、绿色原生 ray 回退 | 真实输入 / 弹药 / MP / 盾 / 动作 |
| R2 | XL2 prepare / commit / dispose、双管与短枪口、有限音频、实际射速保持 | 真实姿态 / 声音 / 槽位 |
| R3 | 两个 bounded 表现消费者，factory / lifecycle / ray 接缝；持久射线负控 | FP20 渲染 / 同路径 MC 与性能 |
| R4 | SBC 控制器 / 弹体 / 复合伤害 / 真源分责，裁剪表，实际碰撞 / 爆炸源执行 | 三档玩法、视觉、插件差异签收 |
| R5 | 八类 / charge 退役闭包，ownership 生成、BOM / stale mirror 门、生产可达性 / CI / 五套原生 runner | 新 SWF ownership / inheritance / function-size 门 |
| R6 | 独立分支 / Draft PR、完整源码 / 资产真源 / 原始证据、精确发布与回退交接、Issue 回填 | 获授权开发机按 [native-handoff.md](native-handoff.md) 完成后由维护者决定合并 / 关单 |

D1/D7：冻结与作者资产身份见 [baseline-inputs.json](evidence/baseline-inputs.json)，无新 SWF 冒充产物；D2/D3/D5：正式入口、普通身份 token、有效帧与退役负控；D4：资源 / 命中一次结算及上表数值裁决；D6：资源上界与压力日志；D8：历史 / source / native 证据分级及失败记账；D9：独立候选、无合 main / 发布 / 提前关单。

精确产物集合见 [publication-closure.json](publication-closure.json)。三包 + Antigravity + 数据需要配套验收；源码候选不能直接替换正式运行目录中任意半套产物。
