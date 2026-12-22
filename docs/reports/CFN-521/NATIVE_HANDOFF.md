# CFN-521｜开发机原生验收交接

**角色**：条件性候选的本地复跑入口。基线 `bb9f497808c444c57f08a61e6edd1de32019e3b8`。
**原始交接状态**　云端未运行本机测试。独立工作树的实测结果、候选身份与未通过项见 [本机记录](LOCAL_VALIDATION.md)。
本文件不授权占用开发机、合并、发布或正式 runtime promotion；这些由本地执行任务的既有授权决定。

完整云端裁决见 [CLOUD_REPORT.md](CLOUD_REPORT.md)，11 处资产身份见 [P0_MANIFEST.json](P0_MANIFEST.json)。
原生准备器、合同测试、诊断副本与回执工具的直接使用说明在 [native README](../../../tools/enemy-motion/native/README.md)。

## 1. 先核候选与环境

使用独立完整检出。确认四个 XML、GroundTargetMotion、CombatMotionTelemetry 与候选提交一致，
当前工作树无他人未提交修改；不要将原帖现场 SWF 与冻结树二进制混用。
本机需现役 Windows PowerShell 5.1、Node、Python/lxml、CS6 和 Flash Player 20。
阅读现役 [测试指南](../../../agentsDoc/testing-guide.md) 与 [编译技能](../../../.agents/skills/as2-flash-compile/SKILL.md)。
唯一编译锁、scratch 事务、未知状态 marker 和人工打开的编辑器文档均沿用既有工具链规则。

云端验证快速复跑（输出在游戏仓外）：

```powershell
node tools/enemy-motion/run-checks.cjs --output ../cfn521-focused
python -B tools/swf-audit/enemy_motion_scan.py --repo . --ref bb9f497808c444c57f08a61e6edd1de32019e3b8 --out ../cfn521-audit/base
python -B tools/swf-audit/enemy_motion_scan.py --repo . --ref bb9f497808c444c57f08a61e6edd1de32019e3b8 --working --out ../cfn521-audit/candidate
python -B tools/swf-audit/enemy_motion_gate.py --baseline ../cfn521-audit/base --candidate ../cfn521-audit/candidate --allowlist docs/reports/CFN-521/AUDIT_EXCEPTIONS.json --out ../cfn521-audit/gate.json
```

审计退出2表示显式语义未决；增量门退出0只表示无新增受支持规则违规，不等于全仓无风险。

## 2. 隔离合同与现役负控

<!-- native-commands:start -->
```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode contract
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode performance
```

入口自动产生 fresh run-id、输入摘要、独立 1024×576/30fps XFL，并复用现役编译锁与 scratch 恢复。
合同预期47个唯一断言；微测仅candidate、单actor的1/8/32请求批次，不切换旧版/A1实现，不签整帧性能。
解析器同时验证0/0编译、FP20版本、本轮SWF身份、trace、执行回执和清理，缺一不得通过。

三版本真实资源的准备命令（`-ActorName` 为实际测试实例名，由本地执行者从当前隔离场景取得）：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode integration -Variant baseline -ActorName <actor实例名> -MaterializeXfl -PrepareOnly
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode integration -Variant local-guard -ActorName <actor实例名> -MaterializeXfl -PrepareOnly
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-enemy-motion-contract-tests.ps1 -Mode integration -Variant candidate -ActorName <actor实例名> -MaterializeXfl -PrepareOnly
```

三份隔离 XFL 分别执行旧版子元件 load、带局部守卫的 load、候选动作帧直接调用。
每份都生成副本发布路径、11 处匹配各自入口的观察点和显式 observer-start/stop bootstrap。必须在已授权的诊断candidate与`cf7_agent_`隔离槽中接入bootstrap；它不会自行启动或修改Host。
准备命令不执行战斗。真实资源、换形、战斗旅程与 ABBA 的已测范围和遗留项见 [本机记录](LOCAL_VALIDATION.md)。

生成后读取该次`native-input.json`的`xfl.target`与`xfl.swf`；先确认`xfl.missing`为空，再按实际路径编译：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target <本次xfl.target> -PublishOnly -VerifySwf <本次xfl.swf>
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull
```

三包编译仅在独立诊断检出中执行；实际承载GTM/CMT的是shared owner，不能仅编译things5便认为类已更新。
这里的publish脚本是既有本机构建入口，不表示正式runtime promotion。保存fresh编译/源/SWF身份，
在受控诊断candidate加载该副本后再执行E1–E6；未运行仍保持NOT_RUN。
<!-- native-commands:end -->

现役负控应复用原有入口：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-ground-target-motion-tests.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-ground-follow-assets.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-navigation-contract-tests.ps1
```

这些入口各自负责其原有范围，不把一个 PASS 代签另一个真实消费者。

## 3. 必须完成的真实资源矩阵

| 组 | 操作与对照 | 必须保留的证据 |
|---|---|---|
| E1 | 测试空间双枪；左右射击、160±ε、目标跨身、贴四边；直接虎形及普通兽王换形；狂暴 a0/空手、反击、a1落雷 | 第一异常前后、同摆位旧/局部守卫/候选、能攻击/被命中/正常退出回战 |
| E2 | 合法起点、非法起点、墙环外空白、不同相位薄墙、ZX/XZ 相反反例、768边界、动态 revision | 请求与实际 X/Z/_y、高度、AABB/深度、拒绝时零部分写入；合法瞬移例外仍有效 |
| E3 | 首帧 begin 与作者帧直接调用顺序；同帧退出重入、同路径重建；目标死亡/空名/切换/重建；暂停、受击、浮空、落地、换图 | 发起时 world/actor/action/target 身份；旧 child 不得借新 owner；清理不得取消别的运动来源 |
| E4 | 地图内合法出画再回视；域外越界；根合法而嵌套 bounds 异常；原生深度 hook 正负控；实际换形；旧弹体 | 轮调度观测序号、可见性/outCount、真实/账本 depth、hook、发射时 stamp 与当前射手身份分开 |
| E5 | 11处逐项；#514 双向平射、#177 代表动作、#516 普通移动导航；另测战宠/佣兵/受击与飞行 | 攻击次数/节奏/伤害和方向没有被修复过程削弱；记录实际资源 SHA-256 |
| E6 | 旧/最小局部守卫/候选同机交替；单/多单位密集请求、长段/拒绝/revision，诊断关闭与开启 | 实际请求和攻击数、hitTest/MC读写/分配、P50/P95/P99、GC、整帧预算与触发率；不能以少攻击换性能 |
| E7 | 重跑源/二进制审计、增量门与正负控 | 完整分母、未知项、漂移和精确例外；无新增未解释高风险写口 |

E4 中深度注入只验证诊断判别力。只有真实初始化、owner/hook 和异常写入链可达后，才讨论深度修复。
E3 中若旧 placed-child 的迟到 load 可消费新 owner，必须停止候选验收并保存最小轨迹；
API 显式旧 owner 被拒绝的单测不能替代这一项。

### 全仓新增P1：白虎兵与白虎战宠

`things7.fla`的`Symbol 772`与`Symbol 805`另有8处同族绝对值追踪，保持距为80；
单位配置118/199/204和战宠47“白虎”复用同一根。这批本轮没有生产迁移，也不在11处overlay或47个合同ID内。
它们先把目标显示`_y`写为自身地面Z，再用自身Z发射Z轴攻击范围30的近战弹，不能当成兽王160入口的同义替换。

后续先用真实敌人/战宠两种角色，对目标地面Z固定、显示高度为0/30/60及自身浮空分别对照，
记录发射时shootZ、实际命中、攻击次数/节奏、保持距80和退出活性。现AI门没有保证目标`_y==Z`。
目标Z=240而_y=180的静态反例可产生60px纵深差；这是构造判据，不能冒充原生已复现。
完成高度与角色合同、8事件身份/路径/提交及真实FLA编译加载核验后，才决定是否以80参数复用共用事务。
完整源成员SHA、108个脚本、根placement、ImportAssets/导出与独立复核保存在证据包`audit/things7/`。

## 4. 性能停止与回退

30fps 的整帧名义预算为约33.33ms；本工单不凭空分配运动子系统的毫秒配额。
先用同一开发机、同一存档副本/场景、同一输入、同一请求与攻击数量收集旧版本分布，记录帧预算余量，
再以同等工作量交替测 A1 和候选。完整原生多单位 E6 未通过前保持 Draft。
单 actor 多请求微测只测局部调用，不是多 actor 整帧结论；毫秒计时器对短调用的分辨率限制须明确。

候选双轴最长请求770次 hitTest，48个同帧长请求36,960次，需特别压测尾延迟。
若出现整帧持续超预算、P95/P99 相对同工作量基线明显恶化、拒绝率破坏合法动作或诊断影响正常战斗，
停止推广，记录预算数据与第一失败场景。优先裁减调用成本或按实际动作限距；不能无界延期、删攻击或统一拉回。

回退四个 XFL 与 GTM 敌人入口；诊断独立撤销。任何编译/scratch不确定状态按原工具链恢复，
保留原始日志及本轮哈希，不删除锁或 marker 伪造健康。正式发布和关单另行取得对应授权。
