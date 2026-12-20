# CFN-512 本地原生接手

**本清单未在云端执行。** 云端交付仅是 P0/P1 源码、自动化回归及独立 Draft PR。
本轮没有占用开发机，没有操作实际玩家存档，没有发布 runtime/Steam，也没有关闭 #512。

输入身份：领取基线 `f5a8d59f94c05a964afb8fada93aa70bace48e8c`；候选以 #512 回执及 Draft PR 的完整 head SHA 为准。
先核对工作树与并行任务，按现行 [原生测试规则](../../../agentsDoc/testing-guide.md#as2) 接手。
证据摘要见 [README](README.md) 和 [CI_EVIDENCE.json](CI_EVIDENCE.json)，不要把云端 PASS 转记为 CS6/FP20 PASS。

## 1. 构建与产物身份

生产改动只有四类，现有模块归属均为 shared：

- `PersistentGunRig`：绑定侧、膝侧、逐手显示 plan 消费、失败撤权。
- `GunPoseTransition`：腕角程、共握、完整 safe 缓存及 Boolean 结果。
- `TacticalAimController`：逐手近场显示/开火分离及当前目标检查。
- `CowboyLongGunRig`：core/transition/reload 失败消费与作者姿态事务。

以 [模块注册表](../../../tools/asloader-modules.json) 为权威，按现行 runner 建立一致三包，不手改 SWF：

| 模块 | CS6 源目标 | 对应产物 |
|---|---|---|
| resident | `scripts/asLoaderBootstrap/asLoaderBootstrap.xfl` | `scripts/asLoader.swf` |
| shared（本轮四类归属） | `scripts/asLoaderShared/asLoaderShared.xfl` | `scripts/asLoaderShared.swf` |
| boot（启动依赖共同验收） | `scripts/asLoader/asLoader.xfl` | `scripts/asLoaderLogic.swf` |

在受控开发环境、项目根目录使用已有入口：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-gun-pose-contract-tests.ps1
```

这里的 publish 是仓库既有 CS6 本地构建脚本，不授权发行、部署或合并。
不要在本轮 fresh 证据上使用 `-SkipCompile`。每个编译目标分别保存真实 CS6 **0 errors / 0 warnings** 的输出、
输入/输出指纹和现行构建回执；有警告也不能记为满足本轮编译验收。
对 fresh SWF 实际读回，确认本轮方法、目标类归属与产物闭包，检查 AS2 方法长度/分页限制；
不能只拿 Node 语法检查或 SWF 修改时间证明内容已更新。

原生测试 runner 会准备隔离 XFL：

- 源目标：`scripts/tmp-cfn107-gun-pose-host/Cf6ActorAppearanceNativeHost.xfl`。
- SWF：仓库根 `Cf6ActorAppearanceNativeHost.swf`。
- 既有入口：[run-gun-pose-contract-tests.ps1](../../../scripts/run-gun-pose-contract-tests.ps1)。
- 新断言所在 `GunPoseContractTest.as`、`PersistentGunNativeTest.as` 连同 `WorldAimInputTest` 编入 focused host。
- 使用真实 things0、装备 RSL、牛仔支线及公共素材位0的现役加载闭包；本轮不改美术，先核身份再决定是否需要重编 RSL，避免无依据全量美术发布。

要求新鲜 trace 同时出现三类零失败汇总（数量由当次原生运行产生，不能填云端数量）：

```text
--- GunPoseContractTest: X/X passed, 0 failed ---
[CFN107Pointer] SUMMARY passed=X failed=0
[CFN107-NATIVE] persistent passed=X failed=0 pending=real-fire/reload-governance/visual/FP20-perf
```

## 2. 自动原生断言与单帧量化

新增原生断言包含：

1. `GunPoseContractTest.bindingSides` 直接使用真实主角四态 profile 和生产 makeArm/solveArm，比较肩、肘、腕及选侧，覆盖有/无 plan。
2. `PersistentGunNativeTest.checkBindingJoints` 在真实 placement 检查主角四态、牛仔三种手枪态和父镜像后的实际矩阵；位置容差 0.06 本地单位，用于 native twip 量化。
3. `checkTransitionRecovery` 明确先进入 lowering 第 2/14 帧并确认两臂有有效解，再只在隔离套件中注入零骨长。
   要求 ready/basis 撤销、全显示矩阵保持、恢复函数后同 token 重算；故障方法在 finally 中恢复。
4. 牛仔长枪另以其真实原生资产验收 core/作者姿态交接。Node 已补 core fit、两臂失败和两臂截断、作者跑姿/引用失效后的缓存回归；不将其源级 PASS 折算成牛仔 native 覆盖。

如果 source-smoke 通过但 CS6 报私有方法动态调用或签名问题，先修测试适配并重跑，不能删除关节侧或失解断言来获得绿色结果。

## 3. 隔离游戏槽位的键鼠与观感矩阵

使用独立测试存档/配置；不得载入或改写真实玩家存档。保留 #107 原射击准入和装备资源闭包。

| 场景 | 必测操作 | 验收点 |
|---|---|---|
| 主角四枪态、牛仔三手枪态 | 零角/零后坐；平射枪线远点；键盘→鼠标→键盘 | 肩、肘、腕回到绑定；肘侧不翻，牛仔空垂手不反折 |
| 双枪逐手 | J/K 各自接管、另一手真实鼠标开火；双向、站走、三档俯仰和持续射击后回正 | 手的优先级、朝向及后坐保持，空闲光标不抢键盘朝向 |
| 近伸直远臂 | 双枪伸直再屈曲；后坐最大值 | 同侧屈曲，不能出现截断腕点却仍允许开火 |
| 反膝阈值 | 长枪 `(180,-21)↔(180,-20)` 双向；单持一、二下压 | 膝无大幅反跳，双脚锁定；走路、双枪、收枪换脚保持 |
| 移动远手 | 无指针休息100帧，Y=-320；前5帧X=38/64/8，第6帧起X=39/65/9 | 三态约180°突转消失；做固定两端、反向、左右镜像对照 |
| 手枪2交接 | 悬停 `(150,-220)` 站稳后指针失效，逐帧记录第2/18帧 | release=0时两握点贴枪；随后正确放手、远手接枪 |
| 近场无解 | `(2,-90)`、`(10,-105)` 周围横向/竖向往返及小圆 | 不反指、不突然平射、不在恢复一侧翻转；松指针收枪无额外绕转 |
| 保留合法角 | `(0,32)` 副手约+102.31°；完整环扫 | 无±95°硬限，合法目标保留，轴误差<0.15° |
| 逐手火控 | 主手合法副手无解、随后恢复首次短按 | 只扣合法手弹药，无延迟遗留弹，恢复首次输入不丢 |
| 故障与恢复 | 隔离注入失败/截断；暂停、失焦、切枪、旧实例失效 | 无旧求解坐标、无半套显示和旧开火权；重新有效后可恢复 |
| 过渡打断 | 收枪/举枪反向，开火打断，换弹进出，牛仔跑姿/回站 | 整姿态缓存与实际显示一致，不恢复到过期姿态 |

上述指针坐标以角色世界原点、朝右描述，朝左镜像；不得把界面屏幕坐标直接当测试世界坐标。
完整环扫圆心 `(0,-98)`、半径 130/260/510、步长2°，分别看左右、站走、零/最大后坐。
鼠标近场显示投影是有限资产域方案；新枪架须重新验证后缘 anchor 位于前向输入半面外。

## 4. FP20 性能与回执

使用同一场景、实体数、图形包与输入轨迹对比冻结基线/候选。分别记录稳定射击、收举过渡及近场来回的帧时分布、
掉帧与分配/GC迹象，尤其注意完整 safe 矩阵复制和原生 transform.matrix getter 的实际成本。
源级热路径没有 new，不代表 Flash 内部零分配；不以 Node wall time 代替 AVM1 性能结论。

本地回填 #512 时将以下证据分开：

- 精确输入 commit 与三包/RSL/test-host 产物身份。
- 本轮真实 CS6 编译的错误/警告计数及 SWF 读回。
- 原生套件新鲜 trace 与零失败汇总。
- 隔离游戏行为、逐帧人工观感、FP20 性能结果及残余问题。

全部完成前保留 Draft 和 open 状态。本清单不增加 P2 功能或自动合并/正式发布授权。
回退仅撤回该候选源码并重建一致三包；无需存档迁移，不混搭旧 host/新 SWF 或只替换单包。
