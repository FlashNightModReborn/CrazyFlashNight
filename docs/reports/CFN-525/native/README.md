# CFN-525 隔离原生接手

当前状态：**NOT_RUN**。本包未使用开发机、未编译 CS6、未运行 FP20、未修改游戏生产文件。本页给出后续本地授权阶段的最小接手步骤。

## 内容和证据边界

- `Aim525Geometry.as` 是**测试专用**候选适配。`sample(target,out,policy)` 的 0 为现役 `TacticalAimController.targetPoint`，1 为现役点夹入当前 `area.getRect(gameworld)` 的每轴 4px / 四分之一宽度较小者内边界，2 为当前框心。1 的旧点无效时显式回退框心；area 缺失/畸形则显式回退旧点；目标无效或 Z 非有限则拒绝。输出 `worldX/worldY/worldZ/valid/reason/boundsReads`。不缓存、不选目标、不扣弹、不调用随机数。
- `AimNativeFixture.as` 用实际 `MovieClip` 与 `getRect` / `localToGlobal` 验证偏心、翻转缩放、浮空、area 换形、缓存旧框、同名重建、姿态使真实枪口移动。直接调用现役 `GunPoseMath`、`WeaponFireCore.projectAimPoint`、`LinearBulletMovement`、`NormalBulletLifecycle` 与 `ChainGroup.gunReachable`，并在独立 `collisionLayer` 绘制墙。
- 浮空用例特意把 `_y` 已投影与 `浮空高度` 同时设置，用于**辨识输入合同**；不能将此受控样本自动升级成生产浮空双扣结论。
- 出生深度只比较现状与 `shootZ=shootY+1` 的实验，观测到原生地面分类变化也不构成采纳依据。真实完整墙必须挡住 raised 轨迹。薄墙/台阶/地图边缘/非单位 X-Z 映射仍需追加实际关卡证据。
- `run-native.ps1` 默认只给计划，不开 CS6。显式 `-RunNative` 才临时安装三个**之前不存在**的测试文件，并委托已有 focused runner 管理 TestLoader scratch、备份、仓库锁、机器锁和编译宿主。它不改现役 runner 的宿主白名单，不传 `OwnedReadOnlyHost`，不删除锁或不确定 marker。
- `parse-native.py` 拒绝重复/混合 run id、终态缺失、重复/缺失负载和假通过；要求唯一 7×8 微测矩阵及 0 失败。它只给诊断结果，始终 `native_pass_eligible=false`，不验证 Compiler `0/0`、SWF 身份、源码闭包或实际 M134 管线。

真实美术枪姿、真实 M134 原装/磁稳贯穿弹、Host 鼠标输入、目标选择、开火/扣弹/冷却/结算全链与游戏整帧预算**不由此几何夹具代签**。

## 本地最短步骤

下列 `./native/` 相对路径以研究包根目录 `CFN-525` 为当前目录；不要在游戏仓根或 `native` 子目录直接照抄。

先核当前 `AGENTS.md`、AS2 验证规范及 `scripts/FlashCS6自动化编译.md` 的宿主与恢复要求；确认当前阶段获得实际本地测试授权。保留真实存档，不在游戏运行中注入该夹具。

```powershell
chcp.com 65001
powershell.exe -NoProfile -InputFormat None -File .\native\run-native.ps1 -GameRepo C:\CF7 -OutputDir C:\CF7\tmp\cfn525-native-01
```

默认输出 `PLAN_ONLY`；核对目标为 TestLoader，且生产关键输入与冻结基线一致。研究分支只新增文档/工具时允许 HEAD 不同；八个关键生产文件必须与 `7ecf4872aba7` 相同。有源码推进时先比较差异并重跑离线对照，不改脚本内基线掩盖漂移。

```powershell
powershell.exe -NoProfile -InputFormat None -File .\native\run-native.ps1 -GameRepo C:\CF7 -OutputDir C:\CF7\tmp\cfn525-native-01 -RunNative
python .\native\parse-native.py --trace C:\CF7\tmp\cfn525-native-01\unverified-public\flashlog.txt --receipt C:\CF7\tmp\cfn525-native-01\run-receipt.json --out C:\CF7\tmp\cfn525-native-01\parsed.json
```

`OutputDir` 必须是新的目录。`run-native.ps1` 在 focused 正常返回后仍以退出码 **2** 表示归档未闭合；parser 对结构正确的 trace 也返回 **2**，结构/身份不符返回 **1**，两者均不是 native PASS。首次编译失败保留错误输出并修复隔离源码，另建新 evidence 目录。不得用 marker 完成代替 Compiler `0/0`；不得用源静态校验代替编译。

## 现役归档接口的边界

当前 focused runner 在验证后释放仓库/机器锁，而普通新测试域没有锁内独立 trace/SWF 导出参数。它只有 `tmp/focused-testloader-recovery/<runId>/compile-dispatch.json` 的不可覆盖 dispatch 记录；只有白名单 owned-host 分支另有锁内归档，本夹具不能冒用该分支。

本 wrapper 因而区分三类材料：

1. **可绑定的请求记录**：调用前不存在的新 runId 目录、`ownerPid` 等于本次 wrapper 的 PID、精确 TestLoader target 和 runId 一致、时间不早于本轮；必须恰好一项才归档 `compile-dispatch.json`。它证明请求身份，不证明编译/行为成功。
2. **本次调用私有输出**：运行期间直接捕获 `focused-invocation.txt`，不从共享日志反推。它可记录 focused 的自检结论，但不能给随后拷贝的 SWF 绑定身份。
3. **未绑定的公共副本**：`unverified-public/` 内日志及 SWF 全部写 `UNVERIFIED_POST_LOCK_COPY`。即使 mtime 新、trace runId 正确、hash 之后未变，也不能证明它们属于本次锁内验证的产物。parser 不将其升级为 native PASS。

要取得可签收的完整原生回执，后续本地施工须使用**经审阅的锁内独立归档路径**，把 trace、Compiler `0/0`、SWF hash、输入 identity 和 runId 原子地落入本次目录，再按现役宿主/恢复合同完成核验。本轮不改生产 runner、不新增或伪造 lease、不在 focused 外预占同一 mutex，也不在锁释放后重获锁来追认旧公共字节。完成该能力前，`-RunNative` 只适合诊断，不能作为签收入口。

focused 的终端微测判据已经收窄到唯一 `workload=worst-fallback repeat=7 order=BA policy=2` 行；原先仅按 workload 的宽匹配会命中 8 行，与 focused 的“必须恰好一次”合同冲突。

## 必须保存的原生回执

1. 源路径、HEAD/tree、关键生产文件与三个夹具文件 SHA-256、实际 CS6/FP20 版本及路径。
2. 本轮新鲜 Compiler `0 errors / 0 warnings`、SWF SHA-256、bytecode 大小门结果。
3. 相同 focused run id 的 Start/Complete、`AimNativeFixture Checks Failed: 0`、全部 POINT/CACHE/IDENTITY/MUZZLE/PATH 记录。
4. 56 条 BENCH 行与 FRAME 行；同版基线至少 8 次/负载，候选分别 AB×2 + BA×2。不要用毫秒级短批次的 0ms 或单次离群签收预算。
5. `run-receipt.json` 的 dispatch 绑定、公共副本未验证标记、返回后的 scratch hash 观察及不确定状态。返回后 hash 观察不是锁内恢复证据。若不匹配或 marker 存在，三个新测试源会保留供核查；走现役恢复协议，不能手删锁/marker 再跑。

**目前原生执行全为 NOT_RUN。** 本 wrapper 将来可记录 `RUNNER_RETURNED_ARCHIVE_UNBOUND` 或失败；parser 只给 `TRACE_SHAPE_VALID_UNVERIFIED_ARTIFACTS` / `TRACE_REJECTED`。在锁内独立归档闭合前，两者均不得填写 `NATIVE_FIXTURE_PASSED`，更不能代签 `GAME_SCENE_PASSED`。

## 性能含义

七种**模拟调用负载**：idle（0查询）、follow-no-fire（1）、single-gun（1）、overlap（16）、continuous-fire（2）、multi-consumer（8）、worst-fallback（16次空area）。每个定时批次 500 轮；0/1/2使用相同输入且调换顺序。"overlap" 在本夹具只代表同帧查询次数，不运行生产目标遍历或排序。

候选 1/2 每次取样 1 次原生 getRect，生成 1 个原生边界属性袋。候选自身无新增普通对象，但 getRect 分配不可隐去；无跨端调用、无随机调用、无后台积压。生产旧点通过自身方法执行，测量包含调用开销。未把离线语言速度或调用次数折算为 AVM1 ns。候选 1 比框心多一次旧点计算，需用实测决定几何收益是否值得。

FRAME 仅为**夹具自身**相邻 onEnterFrame 间隔，包含微测与 trace；不是 CF7 战斗整帧。该数据不能代表 GC，GC 记 `NOT_OBSERVED`。后续完整战斗单独采集 P50/P95/P99，按同命中工作量与实际命中数量分栏报告。

## 实际 M134 接手顺序

1. 原样重跑 `scripts/run-vertical-pierce-coverage-tests.ps1` 与 #489 已验收常规场景；出现退化先停候选，不重写联弹本体。
2. 使用项目既有隔离测试玩家/槽位入口，原装 M134、磁稳贯穿弹与普通直射控制各记录关闭目镜、主动锁定、主动期间鼠标接管、键盘回退。不能在真实存档做测试。
3. 同一目标记录：实例/普通对象 generation、所处世界 identity、采样帧与 phase、原 `_x/_y/Z/浮空高度/身高/中心高度`、当前 area 边界与缓存边界及更新时间、指针身份和来源、选中/拒绝对象、姿态许可与限制、pre/post pose 枪口、出射 XY/Z、首个 map sample、首触与退场、随机流调用计数和结算。只记录本发，不让普通弹追读目标。
4. 候选只切换选点因素，出生深度/手动深度分开切换。双向极端俯仰、近身、枪口后/同点/近垂直、同屏幕 Y 跨正负 Z、左右镜像、墙前/墙后、空地/边缘/倒地/浮空按对照采样。
5. 输入连续移动：明确指中→边缘→空地→后排→撤销→恢复，记录切支次数、最大深度跳变量、吸附数量和退出帧数。缓存另测死亡、同名重建、换场、暂停恢复、切枪，禁止历史点黏旧靶。
6. 生效前分别签收几何可达、真实接触、真实结算和人验意图；不要把 HP 未动全部记作几何 MISS。任何新增穿墙/穿地/超程/无输入接管/非法扣弹或重复结算均否决直接落地。

该清单不要求本轮占用开发机，也不授权合并、发布或关单。

## 离线自检

```bash
python native/verify-native-static.py
```

该检查实测窄终端表达式只匹配一次、旧宽表达式匹配八次，并覆盖完整合成矩阵、缺终态、重复数据、混合 runId、错请求身份、改动副本 hash 和伪造 PASS 提示。合成成功只证明解析器能处理输入，原生仍为 `NOT_RUN`。
