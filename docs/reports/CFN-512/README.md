# CFN-512-PRO：关节选侧、持枪过渡与近身逐手瞄准

状态：**P0/P1 云端源码候选已完成；CS6、FP20、实际游戏与人工观感待本地验收。P2 未实施。**

- 工单：[CFN-512-PRO](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/512#issuecomment-7883210998)。
- 冻结 main：`f5a8d59f94c05a964afb8fada93aa70bace48e8c`。
- 冻结 tree：`092ee583f66b01d7bfd6ff80913d33a37727ad2a`。
- 候选分支：`codex/cfn-512-pro-p0p1-20261220`；精确候选 commit 以本报告所在 Draft PR head / #512 完成回执为准。
- 机器摘要：[CI_EVIDENCE.json](CI_EVIDENCE.json)；本地接手：[NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)。

以下数字均为生产 AS2 方法体在现有 Node source executor 内执行的结果。
Matrix、MovieClip、Host 与弹药/子弹出口有明确测试端口，不能替代 AVM1、CS6 或实际游戏证据。

## 1. 实际修改

### P0：绑定侧是局部关节的不变量

`PersistentGunRig.makeArm` 统一用 `(肩→腕)×(肩→肘)=uy*lx-ux*ly`，创建时缓存，
`solveArm` 不再因为枪态、是否有鼠标 plan 或父容器镜像翻侧。
近共线采用 `|cross| < upper*lower*0.01` 的无量纲阈值，逐臂显式传入默认侧。
当前主角四态、牛仔三种手枪态的两臂默认都是 +1；显著负叉积仍保持原画负侧。
没有改变 `GunPoseMath.solveTwoBone` 的通用语义，也没有修改生成的姿态数据。

`bendLeg` 按同一个叉积约定保持原画膝侧。站立下压前后仍锁定脚点；走路、双枪和收枪换脚保持原规则。
双枪远臂约 `0.001683396` 的伸直余量仍使用严格可达判据，不能用截断腕点凑成“成功”。

### P1：腕旋转与对应枪共用路径

`GunPoseTransition.part` 用对应枪的完整角程作为腕旋转参考，只归一化腕相对枪的角差。
枪身原路径及高仰角收枪经过身前的肩腕弧线保留；没有对肩腕轴线全局套最短弧。
双枪远腕关联副枪，牛仔永久空垂手仍独立。

握点用端点枪矩阵的仿射逆变换恢复，避免原先仅旋转近似的微小漂移。
手枪2 `release=0` 时，两腕和枪一起执行 `fitSharedGrip` 的同一平移；真正释放后继续作者轨迹，远手接枪规则保留。

### P1：整套姿态提交与失败撤权

`solve` 区分失败、有效但截断、有效且可达。失败前不读旧解；持握臂必须可达，显式自由臂可使用本次有效截断解。
`apply`、`sampleReload` 返回 Boolean，有限性验证及双臂检查成功后才提交整套姿态。
rig 在失败时撤销 `ready` / `basis.valid`；恢复后同一实例重新求解，不重建容器。

新增固定大小 `_safe` 保存最近完整已验证姿态，`restore()` 同步恢复共享 staging。
这是实际反例要求：只保持显示列表不够，失败前写入的 `_write` 会在下一次 `begin()` 被捕获为错误起点。
牛仔 core fit/solve 与 reload 消费点也检查返回值和可达性。
牛仔作者跑姿/引用失效回退统一经 `acceptAuthored()` 验证、登记，再显示，防止安全缓存落后于实际显示。
无 author guide 的旧资产仍保留身体/头部原生 writer，未抢占其显示权。

### P1：近场展示与真实开火分离

每手真实 `plan` 必须同时满足切线可解与目标位于候选枪口前方；`displayPlan` 仅用于显示。
无效手用当前指针投到最大收枪后的约束圆边缘，仍调用原 `planHandAim`，不复制另一手角度、目标或火控。
单纯缓存最后合法角的中间方案已被竖向往返反例否决：从无解区另一侧恢复时仍会翻转。

投影从约束圆后缘连向当前指针。当前独立手模板在镜像、站走、零/最大后坐的 48 组合里，
后缘最靠前仍是角色局部前向坐标 `-33.250830`，位于可接管鼠标输入的前半面外。
不将该性质推广到任意未来资产；后缘奇点或非有限输入仅保留有限显示袋，不产生射击计划。
新增模板应复跑这个域检查，无需增加新的活动范围框架。

`held` 对应手必须有真实 plan；`manualShotPoint` 仍重采样并使用真实枪口，
并拒绝“旧 plan + 同帧较新目标”。合法另一手继续开火；有效输入恢复后第一次短按可在同帧完成准备与发射。
旧版最终枪口检查已经挡住 `(2,-90)` 的反向副枪，本单没有把旧开火入口调用误报成旧版真实误扣弹。

## 2. 同输入修复前后

坐标及距离单位沿用工单 `man` 局部单位，角度为消除 ±180° 表示差后的实际矩阵旋转。

| 同一反例 | 冻结 main | 候选 |
|---|---:|---:|
| 双枪近肘零输入偏离绑定 | 44.114460 | < 1e-12 |
| 单持手枪远肘零输入偏离绑定 | 131.450975 | < 1e-12 |
| 牛仔空垂远肘偏离绑定 | 9.651862 | < 1e-12 |
| 长枪下压阈值近膝最大位移 | 17.776871 | 0.007038 |
| 同阈值远膝最大位移 | 57.872831 | 0.002086 |
| 长枪远腕，X=38→39/Y=-320 | 179.597144° | 27.312856° |
| 手枪远腕，X=64→65/Y=-320 | 179.580999° | 27.329001° |
| 手枪2远腕，X=8→9/Y=-320 | 179.603744° | 27.306256° |
| 手枪2第 2/18 帧仍共握的腕点误差 | 3.098267，reachable=false | 1.42e-14，reachable=true |
| 失败求解后读取旧坐标 | 4 次 | 0 次 |
| Persistent 失败暂存污染下一过渡 | 8 行矩阵 | 0 行 |
| 近身副枪 y=-90 逐像素往返最大步长 | 172.433738° | 0.617012° |
| 近身副枪 y=-105 同类往返最大步长 | 79.496941° | 0.254492° |
| 近场竖线/小环，每向 4,660 样本最大步长 | 154.941075° | 2.800695° |
| 近场指针失效后收枪累计角程 | 249.095574° | 31.304651° |
| 合法 `(0,32)` 副枪角 | +102.306132° | +102.306132°，仍可发射 |

腕旋转用固定两端、正反移动、左右镜像作对照；对应枪身角程不变，正常轨迹逐帧要求 ready 且零 fallback。
左右、主角/牛仔、站走、后坐的完整环扫共 17,376 个枪口样本，最大轴误差 `1.895e-13°`，维持 `<0.15°` 准入。
真实射击方法体测试确认无效副手零扣弹、合法主手继续发射；副手恢复首个短按当帧发射且只扣一次。
同帧输入更新后，旧 plan 在扣弹前被拒绝，重新准备立即恢复。

## 3. 回归结果与复跑

| 最终候选套件 | Cases | Checks / assertions | 负控 |
|---|---:|---:|---:|
| `persistent-tests.js` | 13 | 778 | 4 |
| `rig-tests.js` | 15 | 476 | 5 |
| `test-aim-rig-integration.js` | 56 | 201680 | — |
| `reload-tests.js` | 11 | 3290 | — |
| `test-tactical-fire.js` | 50 | 3747 | 5 |
| `test-world-aim.js --negative-controls` | 17 | 套件未单列 | 4 |
| `test-512-joints.js` | 45 | 3538 | 同测试基线 34 cases 失败 |
| `test-512-transition.js` | 41 | 608 | 同测试基线 33 cases 失败 |
| `test-512-aim.js` | 23 | 57934 | 同测试基线 13 cases 失败 |
| `test-512-native-source.js` | 15 | 403 | 同测试基线 15 cases 失败 |

十套最终回归全部通过。6 个改动 AS2 文件通过单 BOM 与源码结构检查，`git diff --check` 通过。
文档 `--doc-only` 门通过（原检查器保留既有 warning）；本轮两份文档的 9 个链接/锚点零问题。
新增基线失败来自工程断言，未把缺失模块/环境启动失败算作反例。
原有六套在冻结源码和原断言下全通过，说明其覆盖不足以捕获本次缺陷。

**唯一既有行为预期调整**：`rig-tests` 的 Cowboy core 不可达用例原要求 `ready=true` 的 authored 回退。
这与 #512 明确的“失败不能沿用旧开火权”冲突；现收紧为 ready/basis 均 false、整套显示不变、
无 recoil receipt、同实例即时恢复。其他原断言保留，legacy 身体/头部零写入断言仍通过。
`persistent-tests` 的 Matrix 测试端口赋值保留 Matrix prototype，修正重复原生 getter 冒烟时端口自身的 clone 缺失。
两现有夹具仅增加可导入入口，直接执行仍运行原完整套件和负控。

在候选仓库根目录执行：

```sh
node tools/cfn-107/persistent-tests.js
node tools/cfn-107/rig-tests.js
node tools/cfn-107/test-aim-rig-integration.js
node tools/cfn-107/reload-tests.js
node tools/cfn-107/test-tactical-fire.js
node tools/cfn-107/test-world-aim.js --negative-controls
node tools/cfn-107/test-512-joints.js
node tools/cfn-107/test-512-transition.js
node tools/cfn-107/test-512-aim.js
node tools/cfn-107/test-512-native-source.js
node tools/cfn-107/source-preflight.js --baseline f5a8d59f94c05a964afb8fada93aa70bace48e8c
git diff --check f5a8d59f94c05a964afb8fada93aa70bace48e8c
```

四个 `test-512-*` 均支持 `--baseline <完整 SHA> --output <JSON 路径>`。
在候选测试不变的情况下，用 `git show` 读取冻结生产源码；失败 exit 1 是预期结果。
浅克隆需先获取该冻结 commit。离线包的 `snapshot-files.json` 可通过额外 `--snapshot <路径>` 使用，
每个替换条目都校验 Git blob 身份；两种来源都只改变执行的生产源码。
`test-512-native-source` 保留本轮新原生断言，替换其被测生产方法体，不能解释为已运行原生套件。

## 4. 性能、边界和未完成验证

四个生产类原本均属于 `asLoaderShared`，未改变注册表或构建边界。
新增 safe 矩阵数组只在构造分配：当前最大双枪组合 21 行，每次成功提交进行有限性扫描与 `6×N` 标量复制。
近身显示袋只在 session 创建时分配，投影是常数次运算；没有逐帧 new、回溯迭代或新的通用骨架。
这些是源码与端口计数证据；真实 getter 内部分配、GC 和 FP20 帧时仍待测。

未实施 P2 的空闲手 hover、bodyFollow 分摊、统一硬限角或新骨骼框架；1,086 点混合输入只用于保护既有规则。
未修改生成数据、SWF、弹耗/节拍/换弹提交真源、玩家存档或正式发行包。
原生新增断言覆盖实际绑定关节与侧，以及过渡失解的整套保持和恢复；云端只完成其方法体冒烟。
本地仍须完成 [接手清单](NATIVE_HANDOFF.md) 的编译、产物身份、原生行为、游戏观感及性能四类证据。

回退方式：候选尚未合并时弃用该分支并回到冻结基线；若后续经授权合入，按 PR 的单个修复提交执行 revert，
然后通过现行 runner 重建一致的 asLoader 三包。不要只换一只 SWF，也不需要迁移玩家数据。
