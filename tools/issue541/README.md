# #541 可复跑审计、源码差分和发布门

这些工具检查实际生产方法体、源资产或二进制结构；没有AVM1模拟器，也不写生产SWF。任务与裁决见 [docs/issue-541](../../docs/issue-541/README.md)。

## 快速复跑

Python 3.10+、Node 20+、Git。源门依赖仓库既有工具；本轮实际Python3.12.16、Node24.24.0、Git2.56.1。完整历史模式需固定历史Git对象；CI使用candidate-only，不把跳过历史写成完整差分通过。

```sh
python tools/issue541/run-cloud-checks.py --output tmp/issue541-final
python tools/issue541/run-cloud-checks.py --candidate-only --output tmp/issue541-ci
```

12个顶层步骤包括继承的完整25门、真实源闭包、发布变异负控、PCM/XFL/炮台真源、资产接口/原生夹具登记、事务、渲染、SBC及相邻#535。每步单独日志/exit/耗时/hash；summary绑定当前修改输入hash，`native=NOT_RUN`。旧25门的候选模式仍执行全部现役源门和负控。

## 单项与取证

| 命令 | 证明能力与输出 |
|---|---|
| `node tools/issue541/test-transactions.cjs --output tmp/issue541-transactions` | 固定0x541种子，四历史锚点与候选真实方法体；事务/重入/故障与五变异；加`--candidate-only`不读历史 |
| `node tools/issue541/test-rendering.cjs` | 实际factory/renderer/effect方法体、误接管/双bind反例、缓存成本、七变异；`CFN541_RENDER_OUTPUT`选输出目录；支持candidate-only |
| `node tools/issue541/test-sbc.cjs` | 正式状态/命中、局部声音/姿态、六变异；JSON写stdout；支持candidate-only |
| `python tools/issue541/source-closure.py` | 八旧类/消费者退休、三个shared owner、五产物声明、真源和隔离/退役状态验证；非原生验收 |
| `python tools/issue541/test-publication.py` | 真门内存变异；pending/retired合法fixture配对，禁止无操作mutation冒充负控；不改磁盘 |
| `python tools/issue541/recover-audio.py --check` | 从固定历史Git carrier核对精确PCM；`--source-only`不需历史 |
| `python tools/issue541/assemble-audio.py --check` | 标准WAV→DOMSoundItem/anchor/nativeDAT精确幂等；去掉check会生成源文件 |
| `python tools/issue541/recover-turrets.py` | 当前四炮台导出及14项源闭包、native bitmap、Include/linkage检查；不需Git历史/Java |
| `python tools/issue541/recover-turrets.py --recover` | 固定Git things.swf→隔离FFDec CS6 XFL→选取四导出闭包→确定性源恢复；需要Java及tools/ffdec/ffdec.jar 21.1.1；不写SWF |
| `python tools/issue541/check-assets-and-fixtures.py` | 四壳全矩阵独立golden、SBC正式area、音频profile、exact native suite登记、176方法覆盖 |
| `python tools/issue541/audit.py --baseline 18750bf6eb399d6aa5d4b982e82d984c2e31c8ec --output tmp/issue541-audit-final` | 全方法/物品/五载体与3owner图、真实恢复提交/交叠区间；大元数据按SWF hash去重 |
| `node tools/issue541/audit-startup.cjs` | 按真实ActionScript指令解码root调用与class-init/首帧，JSON写stdout |
| `python tools/issue541/record-decisions.py --audit tmp/issue541-audit-final` | 继承175历史裁决并映射当前176方法/31组；写本单行为账本 |
| `python tools/issue541/check-native-artifacts.py` | 只读检查实际五SWF的类/媒体/placement与已签原生退役回执；当前应BLOCKED且非零 |

`audit.py`全输出较大，包含things0全placement、每个实际结构变化及源映射；提交紧凑索引，完整数据在云端证据包。`unresolvedDenominators`不隐藏重复export、源图缺项或尚未签收的八武器/原生重编。工具不能判定像素、听感、AVM1别名/GC或P95。

## 正常与负控的边界

Node只把宿主MovieClip/时间/音频等边界换为显式端口；核心AS2方法体来自Git或当前源码。oracle使用创建计数、所有者身份、资源守恒和明确golden，变异在隔离VM/内存中作用于真实方法或门，不生成生产旁路。candidate-only跳过历史比较通过独立mode或SKIPPED_HISTORY标记说明，仍运行全部候选回归与刻意变异。

#535默认门已转正式无旧wrapper入口，仍包含其三项EXPECTED_FAIL刻意负控；历史注入可用 `--historical-salvo-ref <frozen-sha>`。新receipt链被旧wrapper吞掉是具名第四个预期失败，不代表历史原版q=1重复齐射，也不作为候选正常失败忽略。

源码门与artifact门必须分开保存。旧二进制现存不代表新源可运行；不能从source green制造native PASS。原生操作、锁、五产物和回退按 [NATIVE_HANDOFF.md](../../docs/issue-541/NATIVE_HANDOFF.md)。
