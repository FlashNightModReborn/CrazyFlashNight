# CFN-525 本地接手与复跑

**当前只完成前置研究和隔离工具。未授权本轮占用开发机、修改生产、合并、发布或关单。**
本页供后续获得本地测试授权的执行者使用。

冻结生产 commit：`7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e`。
冻结 tree：`e46e486039ffbf140f887ae81b8c65bb781ee932`。
根报告：[README.md](README.md)。

## 1. 文件与前置条件

Python标准库、Node内建模块、Git；不需要安装npm包。工具可解压到游戏仓外。
在已有正确检出上只读运行；若生产已推进，先比对`inputs/freeze.json`和`evidence/manifest.json`，明确漂移，不直接checkout覆盖他人工作。
研究分支只有新文档/工具时HEAD可以不同，关键生产字节应与冻结身份相同。

```bash
python /path/to/CFN-525/lab/run.py --repo /path/to/game --out /path/to/evidence/new-run
node /path/to/CFN-525/lab/test_research.js /path/to/game
node /path/to/CFN-525/lab/adapter-final-audit.js /path/to/game /path/to/CFN-525/lab/source_adapter.js /path/to/evidence/adapter-review.json
node /path/to/CFN-525/lab/consumer-readonly.js /path/to/game /path/to/evidence/consumers.json
node /path/to/CFN-525/lab/normal-source-info.js /path/to/game /path/to/evidence/normal-source.json
node /path/to/CFN-525/lab/path-order-control.js /path/to/game /path/to/evidence/path-order.json
node /path/to/CFN-525/lab/horizontal-control.js /path/to/game /path/to/evidence/horizontal.json
node /path/to/CFN-525/lab/offline_bench.js --repo /path/to/game --adapter /path/to/CFN-525/lab/source_adapter.js --out /path/to/evidence/perf
python /path/to/CFN-525/lab/verify_portability.py --repo /path/to/game --run /path/to/evidence/new-run --out /path/to/evidence/second-root
python /path/to/CFN-525/native/verify-native-static.py
```

`run.py`拒绝非空输出目录；每次用新目录。性能命令独立运行，避免同时扫质量矩阵。
`normal-source-info.js`默认读取冻结Git blob；不是静默读取最新资产。
全部命令只产生研究输出，不启动游戏。

原生前先在游戏仓根目录运行已有两项源测试：

```bash
node tools/cfn-107/test-tactical-fire.js
node tools/cfn-107/test-aim-rig-integration.js
```

预期本轮基线分别51 cases/3867 assertions/5负控，56 cases/201680 checks。
源码推进后数字可能变；必须核真实差异，不把固定数量作为唯一通过依据。

## 2. 单例重放

```bash
python /path/to/CFN-525/lab/run.py --repo /path/to/game --replay /path/to/evidence/new-run/inputs.json --case E1--6-auto --out /path/to/evidence/e1-auto
python /path/to/CFN-525/lab/run.py --repo /path/to/game --replay /path/to/evidence/new-run/inputs.json --case holdout-0406 --out /path/to/evidence/clamp-loss
python /path/to/CFN-525/lab/run.py --repo /path/to/game --replay /path/to/CFN-525/inputs/independent-holdout.json --case H2-birth-z-bypasses-original-depth-wall --out /path/to/evidence/birth-wall
```

输入包含原点/当前框/缓存框、指针、模式、武器、D、种子、墙、姿态控制条件。不会仅交一个不可重建的失败哈希。
`results.json`保留源点、目标身份标签、pre/post muzzle、姿态、速度/深度、首4个路径样本及失败、接触/退场、RNG前缀和未观测项。
`target-contacts.jsonl`逐目标；`per-target.csv`逐case主目标；`first-divergence.json`记录首次因素变化；`intent-observations.json`独立保留意图标签。
大结果文件留在研究输出，不复制到生产目录或发布包。

## 3. 原生夹具先诊断，再建立验收闭包

完整说明：[native/README.md](native/README.md)。三个测试AS2文件含单个UTF-8 BOM，生产文件不替换。

```powershell
Set-Location C:\research\CFN-525
powershell.exe -NoProfile -InputFormat None -File .\native\run-native.ps1 -GameRepo C:\CF7 -OutputDir C:\CF7\tmp\cfn525-01
```

默认`PLAN_ONLY`。后续获准执行时显式加`-RunNative`，委托现役focused runner管理宿主、仓库/机器锁、TestLoader备份恢复。
不得冒用owned-host白名单、删除锁/marker、手改SWF或接触真实存档。

**已知限制必须先读：** 普通新域没有锁内独立trace/SWF归档出口。当前wrapper只能绑定compile-dispatch请求和私有调用输出；锁释放后公共副本不具备同轮产物身份。
正常诊断返回也用exit2、`native_pass_eligible=false`；parser结构正确也不升级PASS。
若要正式签收，先由本地任务提供经审阅的合法锁内独立归档，再收集同runId的输入哈希、Compiler0/0、SWF哈希、开始/完成标记、行为日志、scratch恢复证明。
本轮未改现役runner来掩盖这一缺口。

## 4. 实机最小验证顺序

1. **不加候选建立对照。** 用隔离测试玩家/场景，不用真实存档；先复跑#489已验收场景和`run-vertical-pierce-coverage-tests.ps1`。原装M134、磁稳M134和普通直射各保存真实本发参数。
2. **只核E1第一门。** 实际枪口pre/post pose、birthZ、首次12px路径、父弹第一步分别记录。原装半穿前置门与磁稳分开；不要只截准星和HP。
3. **只改主动点。** 现役/clamp/center同输入同随机流独立跑，保留当前正常人形与公开E4对照；特别复跑H1、H4、holdout-0406。不要同时打开出生修正。
4. **单测出生合同。** 原枪口下沉、薄墙、贴墙、墙后目标、完整墙、地面/地图边缘、射程；任何新增绕过不可越过的边界即否决。不能“加个抬高上限”就认为已经守住遮挡。
5. **手动意图人验。** 关闭目镜、主动锁定、鼠标按下接管、同路键盘优先、释放回退；框内→框外16px→真空地、后排选择、垂直仰射、枪口后、撤销/失焦/恢复。strict和现役辅助分开测试，明确玩家要哪种合同。
6. **生命周期。** 移动交叉、姿态换框、倒地起身、浮空、缺框、缓存晚一帧、目标死亡、同名重建、换场、暂停、切枪；记录普通对象generation及几何有效期，不能凭MovieClip路径相等认定同实例。
7. **事务与结算。** 实际创建、扣弹、冷却、命中段/预算、全MISS、免伤、HP、反弹转手分别打点；新增拒发必须在合法事务阶段，普通弹不能在飞行中追读目标。
8. **预算。** 先跑隔离原生微测，再在真实战斗按同输入/同工作量AB/BA反复对照。统计未射跟瞄、连射、重叠、同帧多消费者、回退，最后收P50/P95/P99和可观测GC。微测FRAME并非游戏整帧。

## 5. 下一次生产施工的最小边界

优先只在#525下讨论以下三个独立选择，不牵连#489引擎重写：

- **主动点试点**：确认几何新鲜性与实际枪口后，只处理已选目标，不扩展索敌；先不改手动XY/纵深。候选可被否决。若改为“仅旧点在完整框外才夹点”等更保守策略，这是新候选，需重跑，不能套用本轮clamp数字。
- **显示一致性**：准星XML与UnitUtil对中心高度0/缺失的处理差异有源码依据，可另做小范围一致性治理；不能以显示对齐冒充真实命中改善。
- **手动合同**：strict、现役边缘辅助或显式可选辅助由体验裁决；新增保持/滞后状态还要独立证明退出条件和身份失效，不在本轮数字中获准。

任何未来生产改动应按因素独立回退；新几何接口不改弹种速度、Z容差、碰撞框、预算与伤害，数据无效返回明确失败或旧策略。
若一次新取框尾部代价不值得，保留现状也符合本单排序原则。

## 6. 何时改变本次推荐

夹点若在真实常态姿态出现成片新丢，或需要反复显示树查询才能成立，应弃用或收窄。
出生修正若能提供明确物理起点合同、保守遮挡证据、事务/恢复证据，再作为单独候选重审。
手动strict若玩家明确更重视擦边辅助，则保留现役；若明确优先点地/打空，则可以接受接触机会下降，但不能修改意图标签来制造胜率。
共享抽象需至少两个真实同合同消费者和成本依据；当前G1111与追踪弹证明的是复用边界，未证明统一求解器值得建设。
