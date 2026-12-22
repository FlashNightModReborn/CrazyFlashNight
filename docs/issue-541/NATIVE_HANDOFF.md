# #541 原生验收交接（全部 NOT_RUN）

本文件交接已写好的候选、原生夹具和实际操作入口。云端没有启动CS6/FP20、占用开发机、修改生产SWF或真实存档。**以下命令留给获得本地施工授权的开发机代理顺序执行；不是本次已执行回执。** 主单保持Open、PR保持Draft，五产物不得与旧模块混搭。

冻结baseline：`18750bf6eb399d6aa5d4b982e82d984c2e31c8ec`。候选：`codex/cfn-541-sam4-behavior-20261223`；接续时记录其实际完整HEAD/tree，不把本文件中的分支名当内容身份。若main前进，先评估与候选的交叠，不覆盖别人的代码或接受自动全文件回退。

## 1. 准入、隔离与回执身份

阅读现役 `AGENTS.md`、`agentsDoc/testing-guide.md`、`scripts/FlashCS6自动化编译.md`、本目录README/领域裁决。使用独立候选checkout和专用测试存档槽，保留冻结完整运行集合、原生版本/机器/配置/图形音频选项、实际加载路径。固定输入、种子、装备/插件、目标HP/盾/难度、地图与前景配置；先做基线A/A噪声校准。

不要手写lease、不删uncertain/scratch marker、不抢已打开未保存文档。现役publisher/focused runner持有仓库和机器级mutex、精确lease、持久scratch备份/恢复；按它们报告的恢复流程处理异常。各命令不能并发占用同一CS6。

在临时验收目录保存：完整HEAD/tree/源hash、编译计划、每次编译Compiler Output、32K重试/失败记录、各阶段SWF的sha256、fresh trace、实际五产物集合/加载证明、八武器视频/音频与数值轨迹。任何失败都保留原始输出；修复后生成新的run ID，不覆盖失败记录。

## 2. 源端复核与可重建性

仓库根执行：

```powershell
python -B -X utf8 tools/issue541/run-cloud-checks.py --candidate-only --output tmp/issue541-local-source
python -B -X utf8 tools/sam4-weapons-assets/build.py --check
python -B -X utf8 tools/issue541/assemble-audio.py --check
python -B -X utf8 tools/issue541/recover-turrets.py
python -B -X utf8 tools/issue541/check-assets-and-fixtures.py
```

源码若被CS6改写导致幂等检查失败，先审查实际差异，不能用改golden绕过。四枪壳的原恢复placement已进assembly；两炮台14项真源、声音WAV/DAT/anchor已落盘，正常发布不再依赖旧二进制。需要复现取证时才跑 `recover-turrets.py --recover`，它使用历史Git与FFDec并只重建受管真源；不作为每次发布步骤。

## 3. 正式三包与两美术owner

先请求现役编译计划，再成套发布。禁止只编旧asLoaderLogic塞回当前包，也不运行FFDec注入作为交付。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -PlanOnly -ForceFull -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -ForceFull -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target "flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl" -PublishOnly -VerifySwf "flashswf/arts/new/Antigravity专用素材.swf" -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target "flashswf/arts/things/things.xfl" -PublishOnly -VerifySwf "flashswf/arts/things.swf" -TimeoutSeconds 900
```

五产物是 `scripts/asLoader.swf`、`scripts/asLoaderShared.swf`、`scripts/asLoaderLogic.swf`、Antigravity、things。每步要求本轮Compiler `0 errors / 0 warnings`、实际目标刷新、对应输入不漂移、标准module-set/归属回执。若出现ASO32K分支或字节码函数尺寸问题，保存失败与现役重试全过程；不能用旧Output或零exit替代fresh健康证据。

资源发布后按现役美术协议定向刷新本次修改枪壳/炮台图标及装扮派生清单，保留实际烘焙元数据。不要对全仓图标做无关重烘焙。things0、things-new、主SWF、Host/launcher不是本次要求重编的owner；只有实际归属工具证明另有依赖时再评估扩大，不能为恢复包整包回退它们。

## 4. 原生夹具

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-sam4-weapons-tests.ps1 -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-sam4-sbc-audio-tests.ps1 -TimeoutSeconds 900 -AsyncBehaviorTimeoutSeconds 45
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-shoot-reload-cadence-tests.ps1 -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-weapon-ammo-tests.ps1 -TimeoutSeconds 900
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-context-control-lifecycle-native-tests.ps1 -TimeoutSeconds 900
```

首轮不使用 `-SkipCompile`。第一个runner包含六套：Sam4WeaponsTest、Sam4SbcCannonTest、Sam4Xl2Test、Sam4A24Test、Sam4ProjectileTrailTest、Sam4DisplayLayerTest。每套必须出现本次fresh `N/N passed, 0 failed`，不沿用历史485或离线移植断言数。第二个runner真正加载匹配Antigravity，并在unit和SBC弹体owner分别执行 `SBC541_NATIVE_AUDIO: 7/7 passed, 0 failed`，最终 `Sam4SbcAudioNativeTest: 6/6 passed, 0 failed`；输出并核对前后同一素材SHA。

重点原生反例：同target-path的MovieClip重建后，旧引用/Function不能碰后继；120次Overlay卸载重建不耗尽预约；世界替换、90%/180°/镜像、暂停/恢复；创建后声音异常仍记录已创建轮数；SBC音频resume单位为秒而position是毫秒；两owner stop互不串音；缺linkage必须明确BLOCKED。不能用Node的对象身份或Sound mock代签这些项目。

后三条是现役射击节奏、弹药和上下文控制原生suite（见testing-details的fire-cadence、#535接续），因为本次实际改了共享异常边界。照常保留fresh TestLoader函数尺寸门 `node tools/swf-function-sizes.js scripts/TestLoader.swf --max 60000 --top 15`。如果集中suite触发32K，按现役focused拆分入口治理，不手删测试以通过。

## 5. 八武器正常入口矩阵

从实际XML→装备→控制器→射击/战技入口进入，不直接调控制器来代签玩法。涉及佣兵/NPC时仅验证现役支持的路径，不凭测试桩假定新增能力。

| 武器 | 冻结输入与观察 | 必须保留/裁决 |
|---|---|---|
| XPML21普通 | 左/右，上下瞄准，走/站，最后一弹、空弹、换装、爆炸 | 真枪口与尾焰唯一bind、爆炸只有一次、弹速/消耗一致 |
| XPML21制导 | 满5发、多目标；逐发移动/变向；首发和后续失败；暂停/换装/过图 | 30Hz正常有效帧0/4/8/11/15；资源与MP/CD一次；receipt区分付款与实际发射；取消不回放 |
| A-24 | 三槽、0/3/5/8/12斩杀、插件、阈值/盾/MISS/非目标、创建前后异常 | 标准数值无硬下限；零创建不扣弹；已创建后异常按既有roundCost/perRound规则提交一次；正式穿透规则不回退 |
| XL2普通 | 三槽、双管、末弹、走/站/上下、持键/松开/切枪、暂停 | 100ms、耗弹、热量、姿态、起手loop尾音完整，旧50ms不可复活 |
| XL2死亡激光 | 上项及多段/穿透、projection关闭、native fallback、非目标绿色prism | 只归正式renderer，枪口动画每发一次，电弧/末端和前景遮挡按合同 |
| SBC | 三档/零预算、满蓄自动发射/持续重蓄/松开；墙/地/同目标/盾/真伤/MISS | 7dec合法阶段行为保留；同目标账本；爆炸一次；声音/背负/火衣；碰撞单独签收 |
| 混沌使者 | 标准装备、部署、F回收、HUD/资源、切换/退场、重复boot | #535现役ContextControl/TurretRecall权威不变；图标/枪体frame2正确 |
| 王国毁灭者 | 同上，另录火箭/目标交互 | 现役炮台消费与资源一次；缺源恢复不改变玩法 |

每件武器至少双单位、重复init/dispose、同名世界A→B→A、死亡/失效、迟到任务、100轮进入退出。静默退休与正常业务结束分开观察；最后一次清理不得依赖已取消的tick。普通枪、非目标弹种、其他斩杀消费者作为负控。从未触达Sam4冷路径的普通场景零新增；使用后允许保留1个由世界持有的空Overlay容器及租约，重复进入退出不得增长，本组件无活动驱动/监听，并随所属世界销毁。

## 6. 四项不可跳过的裁决

**SBC碰撞。** 候选正式area40×40；恢复二进制136×136。固定主角/目标坐标，分别录正前、边缘擦碰、同列多目标、前景物件、落地/滚行首触/爆炸半径与伤害。先签“以正式40为合同”或有证据的另一明确尺度；如果改尺度，应在单一正式源/参数修改，另跑数值与伤害矩阵。禁止同时宣称两者完全等价。

**Overlay。** identity-plane正例与所有非identity负例配对。三明确普通MC弹型可用Overlay；XPML单位弹维持WorldY。前景门/柱/高墙、ground/world/HUD层、同名重建、嵌套/镜像/旋转区域均录连续片段。非identity回原区是明确保守回退，不承诺任意仿射顶层等价；若地图要求更广，单开空间合同，不能临时改全局 `gameworld.子弹区域`。

**表现近似与枪壳。** 暖/冷火衣、超过8弹及每帧超过2次冷构建、静态fallback、复位/释放后的作者壳可见性；对比三轮廓缓存和恢复版逐帧噪声。录至少数秒的火焰、火星、耀斑、电弧及收枪/背负，四枪壳包含极近距离/上下瞄准；单帧截图不能签连续手感。

**声音。** 真扬声器/耳机听感，起手/满蓄/roll loop/尾音、pause/resume、换装/死亡/过图立即stop、两owner互不停止、loop接缝和音量。PCM相同只证明样本，不证明Sound域/混音/停止语义。音频fixturePASS也不自动签主观听感。

## 7. 原生性能

同FP20精确版本、硬件、窗口/分辨率、30fps、地图和音画配置；先A/A，再A/B/B/A（A为冻结完整包，B为候选完整包）。每段预热后固定至少1800有效帧，空场/普通枪/单目标Sam4/多武器并发/穿透和SBC过预算各档，至少三轮交换。测试前依据A/A噪声冻结允许退化阈值，不能看候选数据后放宽。

用现役低扰动统计，记录P50/P95/P99、最坏帧、>33.33ms帧数、MC/有效任务/监听/池/渲染提交；真实GC和分配若无可用探针写NOT_MEASURED，不从JS对象计数猜。记录观察器开关配对。普通路径没有新增常驻分配是源码结构判据，try/catch、字符串比较及Sound/矢量缓存的AVM1成本仍由这里判定。

## 8. 载体退役与最终门

在前述十一项原生gate及五项音频字段都有真实证据之前，保持 `QUARANTINED_UNREACHABLE_NATIVE_PENDING`、`nativeStatus=NOT_RUN`，旧carrier原字节不删。期间 `check-native-artifacts.py` 非零BLOCKED属于预期。

全部通过后，维护者将真实结果和证据run ID写入本地回执，再更新 `publication-closure.json`：顶层`state=NATIVE_ACCEPTED_CANDIDATE`，完整十一键都PASS，`nativeStatus=PASS`，legacyAudio的五字段PASS，state为 `RETIRED_AFTER_NATIVE`；`legacyAudio.acceptedArtifacts` 是精确五个output path→实际sha256映射。删除确切的 `sounds/cfx/charge.swf` 是最后的原生接续变更。`releaseAllowed`保持false，源码验收不自授发布许可。

```powershell
python -B -X utf8 tools/issue541/source-closure.py
python -B -X utf8 tools/issue541/test-publication.py
python -B -X utf8 tools/issue541/check-native-artifacts.py --output tmp/issue541-native-accepted.json
```

artifact门还须实际确认：八类不存在，三新类只归shared，四枪壳具名placement正确，音频anchor与两个PCM导出精确，SBCarea匹配已裁决合同，无旧炮台副本。不能仅填PASS字符串换取绿灯；每字段须连向对应fresh日志/视频/产物hash。若选择新的碰撞合同，相关golden/原生门也须附策划裁决变更，不能隐藏修改。

## 9. 原子回退

若原生失败，在独立checkout修正局部owner后整套复测，或整体撤回候选提交；源码、data/asset_source_map、生成配置、XFL/WAV、三模块与两美术产物按同一已记录集合回退。不混搭旧asLoaderLogic/新shared或新控制器/旧音频资产。失败阶段保留carrier，不以恢复全局wrapper作为默认长期fallback。真实存档、主线并行专项、发布渠道均不动。

本轮状态表的十一项均NOT_RUN；使用 [native-acceptance-template.json](native-acceptance-template.json) 在独立run目录填真实结果，模板本身不是验收通过证据。
