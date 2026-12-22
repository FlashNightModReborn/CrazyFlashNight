# CFN-521 特殊位移离线审计与增量门

`enemy_motion_scan.py` 复用当前 `camera_write_scan` 的词法器、`hurtbox_source` 的事件及
XFL 身份约定、`hurtbox_audit` 的 Git/ZIP 输入、`hurtbox_closure` 的导入闭包，以及
`hurtbox_swf` / `swfscan` 的 AVM1、PlaceObject 与压缩容器解析。它不运行生产脚本。

## 复跑

使用 Python 3.11+、lxml 和支持 `git --no-lazy-fetch` 的 Git。输出目录必须在游戏仓库外。先取得待审 commit 的源文件与
FLA/SWF/归档真实字节；缺失输入会登记为未决。以下 `BASE` 为本轮冻结 commit，
`AUDIT_OUT` 为仓库外目录，PowerShell 可按同义环境变量/参数传入。

```bash
python -B tools/swf-audit/enemy_motion_scan.py --repo . --ref "$BASE" --out "$AUDIT_OUT/baseline"
python -B tools/swf-audit/enemy_motion_scan.py --repo . --ref "$BASE" --working --out "$AUDIT_OUT/candidate"
python -B tools/swf-audit/enemy_motion_gate.py --baseline "$AUDIT_OUT/baseline" \
  --candidate "$AUDIT_OUT/candidate" --out "$AUDIT_OUT/gate.json" \
  --allowlist docs/reports/CFN-521/AUDIT_EXCEPTIONS.json
python -B -m unittest discover -s tools/swf-audit -p 'test_enemy_motion.py' -v
```

不带 `--working` 时，工作树字节先与冻结 blob 核对，漂移项从 Git 对象读取；
这允许生产候选施工与冻结输入审计并行。`--working` 才读候选字节，并将当前 Git index 和
未忽略新文件与冻结树取并集，所以候选新文件已经 staged/commit 后仍会收录。
`--paths` 仅作定向诊断，输出 `scope=targeted`，不能替代全仓分母。
`--no-swf` 会逐项标明 `SWF_SCAN_DISABLED`，不能把此结果用作完整审计通过。

## 输出及证据强度

| 文件 | 内容 |
|---|---|
| `summary.json` | 冻结 commit/tree、工具及输出哈希、文件分母、读取结果、类别和显式未决数 |
| `inventory.jsonl` | 所有 tracked 路径逐项归类，所选字节来源、Git blob、SHA-256 或排除理由 |
| `archive-members.jsonl` | ZIP FLA/ZIP/SWC 内所选 XML/AS2/SWF/生成源码、成员哈希及解析状态 |
| `findings.jsonl` | 写口/调用、别名后的 receiver、0 基帧、标签、实例事件、父链、策略审计字段；declaredConsumers 保留动作消费者，unitConsumers 另列 receiver 确实指向单位根的匹配 |
| `finding-groups.jsonl` | 按实际脚本/表达式归组去重，同时保留每个源路径、帧和消费者 occurrence |
| `symbols.jsonl` / `consumers.jsonl` | DOMDocument Include 身份、根 linkage、单位父链、配置引用和实例路径 |
| `swf.jsonl` | 实际 SWF 结构与直线 AVM1 赋值；函数、分支、按钮等不支持语义逐项保留 |
| `closure.json` | 发布目标、SWF Import/Export、源导入和声明式加载闭包；不推断原生实际加载 |
| `gaps.jsonl` | 缺字节、旧 FLA、坏档、动态/不支持语义、源/产物绑定和图遍历界限 |
| `p0.json` | things5 四元件的相关逐帧写口，便于对照十一处追踪处置 |

`HIGH` 是需要审阅的静态写口等级，不等于确认的运行时缺陷。普通动作、受击、投技、飞行、
初始化有不同策略；不能看到直接写口就批量迁移。类别 `PROTECTED_ENTRY` 是登记方法名的调用
索引，未作全程序类型/动态派发解析；须另核 receiver、调用时序、身份、原生行为及产物新鲜度。
`policyAudit` 中未证明的字段保持
`NOT_INFERRED` / `REVIEW`，不能拿默认值冒充完整业务判定。

XFL 帧与标签来自实际作用域，实例 load/enterFrame/unload 保留事件；注释和字符串常量不作为
执行写口。仅支持有界脚本内别名、常量 bracket 和 setProperty；计算路径、跨函数别名、动态
派发和脚本生成仍需审阅。生成器只检查源码字符串，不执行生成器，也不假设模板已进入运行包。
局部动画/弹体坐标不与单位根写口混算；`swapDepths` 保留兼容调用类别，不当作深度缺陷。
同目录的 `*Test.as` / `*Fixture.as` 仍按测试来源归类。弹体负控仅豁免 bullet 责任域中可明确
识别的 `bullet` / `projectile` / `子弹` receiver；同文件对 victim/actor 的写口不因目录名免检。
单位自身 `Z轴坐标 = this._y` 单列显示同步审阅，不能冒称目标吸附已证实。

读取与解析分别判断：`inventory` 内存在 SHA-256/bytes 说明实际字节已读，`status=ERROR`
并不必然代表文件缺失，例如旧版非 ZIP FLA 或不支持的语义可在实读后失败。汇报缺失字节
应按无 SHA-256 的失败行计数，解析/格式失败另列；`denominator.readPaths` 是实际读入数。

## 增量门的含义

门禁比较位置与规范化表达式指纹。改动既有风险写口会产生新指纹，并标明
`MODIFIED_EXISTING_SITE`；不会因旧位置在基线内就豁免。旧债继续显式统计，新增高风险写口
退出 1，新覆盖退化退出 2；无新增支持规则违规才退出 0 / `PASS_INCREMENT_ONLY`。
指纹按 occurrence 计数比较，在旧位置复制一段完全相同的写口仍会报告
`ADDED_IDENTICAL_OCCURRENCE`，不因去重丢掉新增消费次数。
若需要合法例外，`--allowlist` 接受 `exceptions` 数组，每项必须指定精确 fingerprint、reason
及责任域 owner；默认最多豁免一处新增 occurrence，多处须显式设置正整数
`maxAdditionalOccurrences`。工具不会生成、扩大或自动批准例外。

`coverageExceptions` 只接受经独立审阅的动态生成模板，必须同时匹配精确 path、sourceSha256、
gapKind，并填写 reason/owner；不支持缺字节、解析错误、SWF 或加载闭包例外。本单附带的
JSON 只确认离线 A1 反事实/诊断副本生成器的精确源字节，源码变化即失效。原始未决仍在
`newCoverageGaps`，接受回执单列 `acceptedCoverageExceptions`；没有提升解析覆盖率。

两边 scope/schema/toolVersion 必须可比，扫描输出哈希须匹配；全仓候选不能偷偷缩减分母。
出现扫描中工具源码变更时，输出显式未决，必须用稳定工具重跑。改动二进制 SWF 只要包含
坐标赋值或部分解析程序，即使未知项数量未变，也进入 changedBinaryProgramsRequiringReview，
不能借旧覆盖缺口偷过增量门。此项不证明新增二进制内容有缺陷，只要求独立核验。
该命令是可选的开发校验入口，没有改动 CI 或发布流程。历史未解析项仍未解析，不把增量通过
包装成全仓 clean。原生 CS6/FP20、加载库、第一异常、动作退出及 AVM1 性能始终另验。
