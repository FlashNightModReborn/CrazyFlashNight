# #541 / R7 可复跑源码关系、作者变体与版本验收

这些工具检查实际生产方法体、源资产或二进制结构；没有AVM1模拟器，也不写生产SWF。任务与裁决见 [docs/issue-541](../../docs/issue-541/README.md)。

## 快速复跑

Python 3.10+、Node 20+、Git。源门依赖仓库既有工具；本轮实际Python3.12.16、Node24.24.0、Git2.56.1。完整历史模式需固定历史Git对象；CI使用candidate-only，不把跳过历史写成完整差分通过。

```sh
python -B -X utf8 tools/issue541/run-cloud-checks.py --output tmp/issue541-r7-history
python -B -X utf8 tools/issue541/run-cloud-checks.py --candidate-only --output tmp/issue541-r7
python -B -X utf8 tools/issue541/run-cloud-checks.py --candidate-only --list
python -B -X utf8 tools/issue462/run-cloud-checks.py --candidate-only --only existing-combo-focused --output tmp/issue541-r7-combo
```

15个顶层步骤包括继承的完整25门、真实源闭包、发布正反例、当前PCM/XFL/炮台真源、资产接口/原生夹具登记、事务、渲染、SBC及相邻#535，另加R7真实冷却、作者内容和作者资产三组。每步保存日志/exit/耗时/hash与单项复跑命令；summary绑定HEAD/tree及未提交输入，`native=NOT_RUN`。完整历史模式也向继承25门传递历史模式，历史生成器读取同版依赖。

控制台把SAM、相邻夹具、全局格式和共享基础设施失败分别标出，不把外部红灯当作SAM玩法问题。`--only`可重复选门，回执明确`completeSuite=false`及未选清单，不冒充完整回归。全仓其他CI由#552负责。旧462门不重复扫描全仓退休消费者；该扫描在本轮源闭包检查中执行，负控复用输入内容快照。

## 单项与取证

| 命令 | 证明能力与输出 |
|---|---|
| `node tools/issue541/test-transactions.cjs --output tmp/issue541-transactions` | 固定0x541种子，四历史锚点与候选真实方法体；事务/重入/故障与五变异；加`--candidate-only`不读历史 |
| `node tools/issue541/test-r7-transactions.cjs --candidate-only --output tmp/issue541-r7-transactions` | 真实玩家释放/Input/ManualCooldown；接受后异常、未知结果、身份/重入、ordinary/double/borrowed/turret和完成推进；去掉candidate-only复现原PR与集成前反例 |
| `node tools/issue541/prepare-r7-native.cjs --output tmp/issue541-r7-native` | 仅准备临时TestLoader：真实玩家方法逐字复制、单BOM、源/模板hash；加`--check`拒陈旧准备。本地安装/恢复走事务文档和现役runner，原生NOT_RUN |
| `node tools/issue541/test-r7-author-content.cjs --candidate-only` | A-24 30种输入组合、当前XML；SBC独立HP/伤害来源、非默认蓄力/射速/枪口/声音与真正生产方法变异 |
| `python tools/issue541/test-r7-author-assets.py --candidate-only --output tmp/issue541-r7-author-assets.json` | 当前默认生成不漂移；合法矩阵/area/爆炸参数/音源替换通过，缺失/重复接口等实际失败 |
| `node tools/issue541/test-rendering.cjs` | 实际factory/renderer/effect方法体、误接管/双bind反例、缓存成本、七变异；`CFN541_RENDER_OUTPUT`选输出目录；支持candidate-only |
| `node tools/issue541/test-sbc.cjs` | 正式状态/命中、局部声音/姿态、六变异；JSON写stdout；支持candidate-only |
| `python tools/issue541/source-closure.py` | 八旧类/真实启动消费者退役、catalog与受保护入口、当前真源和隔离状态；旧退役回执只做历史结构核对，绝不宣称本轮native PASS |
| `python tools/issue541/test-publication.py` | 隔离输入/小型Git样本，两合法完整版本及错配、混包、假PASS、缺证据、Windows路径、实际导出负控；不改共享生产输入 |
| `python tools/issue541/recover-audio.py --check` | 固定历史Git carrier的精确PCM取证；日常`--source-only`读取当前可编辑WAV，不比较旧hash |
| `python tools/issue541/assemble-audio.py --check` | 当前WAV→DOMSoundItem/anchor/nativeDAT幂等；去掉check生成源文件。现役编码器输入为PCM16 mono/44100，路径、时长和波形可换 |
| `python tools/issue541/recover-turrets.py` | 当前四导出可编辑依赖闭包、native bitmap、Include/linkage；不冻结历史14文件hash；`--historical`只验证原恢复Git快照 |
| `python tools/issue541/recover-turrets.py --recover` | 显式重新安装历史恢复源，会覆盖该闭包内后续作者编辑；仅历史恢复用途，正常创作/CI不执行。需Java、FFDec 21.1.1，不写SWF |
| `python tools/issue541/check-assets-and-fixtures.py` | 当前配方→枪口/动画矩阵、唯一接口、area、物理轮廓、爆炸参数；音频profile与native suite登记；176方法仅是历史账本自洽 |
| `python tools/issue541/sbc-collision-compare.py --output tmp/issue541-r7-collision --materialize-xfl` | 从同一真源建立临时40/136与独立爆炸对照；不注册两套生产实现，不修改源/SWF；云端结果不是原生命中结论 |
| `python tools/issue541/audit.py --baseline 18750bf6eb399d6aa5d4b982e82d984c2e31c8ec --output tmp/issue541-audit-final` | 全方法/物品/五载体与3owner图、真实恢复提交/交叠区间；大元数据按SWF hash去重 |
| `node tools/issue541/audit-startup.cjs` | 按真实ActionScript指令解码root调用与class-init/首帧，JSON写stdout |
| `python tools/issue541/record-decisions.py --audit tmp/issue541-audit-final` | 继承175历史裁决并映射当前176方法/31组；写本单行为账本 |
| `python tools/issue541/check-native-artifacts.py` | 默认BLOCKED。显式`--acceptance <path> --acceptance-sha256 <sha>`才检查选定轮的真实Git身份、输入、五SWF、观察/附件；四炮台导出逐名唯一 |

`audit.py`全输出较大，包含things0全placement、每个实际结构变化及源映射；提交紧凑索引，完整数据在云端证据包。`unresolvedDenominators`不隐藏重复export、源图缺项或尚未签收的八武器/原生重编。工具不能判定像素、听感、AVM1别名/GC或P95。

## 正常与负控的边界

Node只把宿主MovieClip/时间/音频等边界换为显式端口；核心AS2方法体来自Git或当前源码。oracle使用创建计数、所有者身份、资源守恒、独立公式和有明确输入的固定样本；不把当前函数的输出倒做预期。变异在隔离VM/小型临时源中作用于真实方法或门，不生成生产旁路。candidate-only跳过历史比较会标明mode或SKIPPED_HISTORY，仍运行全部当前候选回归和刻意变异。

工程不变量、可演进内容、历史样本和一次迁移验收的分工见 [R7.md](../../docs/issue-541/R7.md)。当前合法变化必须通过关系测试；固定历史反例不随新内容改写。版本回执校验能拒绝缺材料、错版本与被改文件，不能自动证明人类录像真实性；日常源PASS不替代真实验收。真实Windows/CS6/FP20未运行即NOT_RUN。

#535默认门已转正式无旧wrapper入口，仍包含其三项EXPECTED_FAIL刻意负控；历史注入可用 `--historical-salvo-ref <frozen-sha>`。新receipt链被旧wrapper吞掉是具名第四个预期失败，不代表历史原版q=1重复齐射，也不作为候选正常失败忽略。

源码门与artifact门必须分开保存。旧二进制现存不代表新源可运行；不能从source green制造native PASS。原生操作、锁、五产物和回退按 [NATIVE_HANDOFF.md](../../docs/issue-541/NATIVE_HANDOFF.md)。
