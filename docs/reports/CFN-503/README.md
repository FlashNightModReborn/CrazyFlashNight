# CFN-503｜容器生命周期原生实验与条件性裁决

**交付状态：A 阶段研究候选；CS6 编译、FP20 新实验、正式入口和玩家事故回访均未执行。#503 保持 Open。**

本包执行 [主工单 CFN-503-CONTAINER-LIFECYCLE-RESEARCH-PRO-R0R5](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/503#issuecomment-7879018444)。
冻结基线为 `f568eaab27699bedbab6d2900ec5be61c3264739`，tree `8ee6707c589da01860282f8843ce1f5a7ff46956`。
仅新增本目录的研究、夹具与工具；没有修改生产 AS2/XFL/SWF/runtime、玩法数据、存档或发布链，也没有占用开发机。

## 接手入口

后续开发机 Agent 先读 [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)，再按结果读 [ADR.md](ADR.md)。B 原生实验与 C 生产施工均须已有独立授权。
本轮不预选生产路线。三种实验目标都已实际在云端生成可解析的独立 XFL/AS2 输入，未生成 SWF；首次真实 CS6 0/0 仍是明确门禁。

| 入口 / 真源 | 用途 |
|---|---|
| [HISTORY_AND_HYPOTHESES.md](HISTORY_AND_HYPOTHESES.md) | #167/#173/#176/#396/#448/#107/#488 继承，ChatGPT/Gemini 承重假设与证伪条件 |
| [INVENTORY.md](INVENTORY.md)、[inventory.json](inventory.json)、[call-edges.json](call-edges.json) | 全量覆盖、调用位置、消费者和模块闭包；明确结构解析缺口 |
| [ADR.md](ADR.md)、[decision-table.json](decision-table.json) | A/B/D/C/独立世界对象路线，最小补丁草案、停止与回滚条件 |
| [NATIVE_HANDOFF.md](NATIVE_HANDOFF.md)、[REGRESSION_GATES.md](REGRESSION_GATES.md) | 明确执行命令、结果落点、最低原生与正式入口门 |
| [CLOUD_EVIDENCE.json](CLOUD_EVIDENCE.json) | 本轮实际执行、未执行、工具检查与阶段授权状态 |
| [native-result.schema.json](native-result.schema.json)、[native-review.schema.json](native-review.schema.json) | 实际运行事件/回执结构与带证据的人工原生审阅；不能代签授权 |
| [tools/research.py](tools/research.py)、[tools/run-native.ps1](tools/run-native.ps1) | 离线准备、真实 CS6/FP20 采集、身份检查、事实判定及条件决策 |

## 研究收敛

1. **同名静态/动态遮蔽是待测假设。** #167 的真实区域失效和 U3 的旧引用重定向支持认真检验名称路径，不能推出“负深度永远优先”。E01–E04 同时观察名称、已知槽位、普通 Object token、父级、回调与固定矩形像素；不把任何单一信号当物理卸载真值。
2. **击飞来源与旧回调是一条独立风险链。** 新技能的落地责任、旧 knockback 的退出、生产即时 `_tick` 与真实时间轮调度需一起验证。单独补 `closeKnockback`、按 `state != 击倒` 清源、关闭所有空中来源均未获裁决支持。
3. **换装交接可独立成立。** E07 同时测真实完整装备事务和刻意隔离的 validator/refresh 边界；正常站走、同槽换枪、卸枪、双枪降级、只换衣分别观察。保留 #448/#488 的完整 Buff/dispatcher 单向重建与 HP/MP 绝对值，不为旧持枪 token 另开属性旁路。
4. **通用 attach 入口并不覆盖全体消费者。** 火凤、前治安官存在旁路；牛仔静态上身也不是通用动态 depth 0。若收益仅在明确动态域，优先 D 的有限闭包；稳定宿主路线 C 必须另行裁决。
5. **源代码风险不等于玩家事故已闭环。** 当前缺录像、残留父级/深度、是否随角色平移、持枪模式与运行包身份。E05/E07 即使各自命中，也不能反向声称已证明 #503 的残留是同一根因。

## 成本与实际覆盖

| 目标 | smoke | full | 作用与界限 |
|---|---:|---:|---|
| micro | 24 | 62 | E01–E04；独立 placement/同名/旧引用/phase/改名/稳定宿主微型对照，无生产 RSL |
| production | 6 | 46 | E05/E06/E08/E09；真实主角 XFL、路由和空中生产函数；场景/输入等外围隔离，射击就绪使用明确 sentinel |
| gear | 2 | 22 | E07；真实主角与衣服/枪资源、CharacterBuild 事务、完整刷新、真实枪初始化；不执行射击/换弹提交 |

每个目标每次选择只需一个独立编译目标。先 micro smoke，再有资源资格的 production/gear smoke；身份或环境失败就停止对应目标，保留首因。smoke 不足以选生产路线；完整集合与正反控决定可选闭包。

E09 的有界循环有真实次数、病例时间、槽位/注册/任务快照，但不提供生产 GC、完整物理对象数、全部订阅、世界卸载或完整暂停证明。`probe_identity_registrations` 是探针故意保留的普通对象登记数，不能解释为游戏内存泄漏。

## 云端复跑

Python 3.10+、Node 与 Git；不需要安装依赖，不启动 CS6 或播放器：

```bash
python -B docs/reports/CFN-503/tools/research.py check
python -B docs/reports/CFN-503/tools/research.py plan
python -B docs/reports/CFN-503/tools/test_research.py
python -B docs/reports/CFN-503/tools/test_native_runner.py
```

全库清册复跑见 INVENTORY；其当前预期退出码 2 仅对应三份已记录的生产 XML 结构缺口，不允许改成无条件绿色。

`case_end PASS` 只表示刺激与观测窗口完成。`analyze` 先检查实际产物与事件身份，再单独输出每个陈述的 PASS/FAIL/INCONCLUSIVE；“假设没发生”不是“实验没运行”。`decide` 没有原生输入时所有可实施路线均阻断，始终输出 `production_authorized=false` 和 `production_ready=false`。
